/**
 * ServerAdapter — the v6 write-behind cache behind the StorageAdapter seam.
 *
 * The interface stays SYNCHRONOUS (get/set/remove/clearForCurrentUser) so the 6
 * Pinia stores + expense-history.ts + the router guards are UNCHANGED. The trick:
 *   - get(key)  reads an in-memory cache synchronously (warm-filled at boot by
 *               hydrateAll() BEFORE the app mounts — see main.ts).
 *   - set(key)  writes the cache synchronously, THEN schedules a per-key debounce
 *               flush (PUT /api/planner/{key}). A keystroke storm coalesces to ONE
 *               PUT after the last edit. A failed flush is re-queued on a capped
 *               exponential backoff (never dropped — gh #37), reset by a fresh set().
 *   - the ONE async seam is hydrateAll() (one concurrent GET per SERVER_KEYS entry), awaited at boot.
 *
 * Only the server-backed entityKeys (SERVER_KEYS) go over the wire. Client-only prefs
 * (active-seed, tour-dismissed, …) fall through to a userId-scoped
 * LocalStorageAdapter so they still persist locally.
 *
 * sendBeacon flush-on-unload is DEFERRED to Phase 2 (DEFERRED-v6.md) — Phase 1
 * accepts the <1.5s tab-close loss window (rare; honest call-out).
 */

import { type StorageAdapter, LocalStorageAdapter } from "@/lib/storage-adapter";
import type { SaveStatus } from "@/lib/save-status";

/**
 * The server refuses a save of these made from an out-of-date copy (another tab or device saved
 * after this one loaded), because the save replaces the whole document and would delete the other
 * device's changes. The other keys are written by the app itself as pages load.
 */
const REVISIONED_KEYS: ReadonlySet<string> = new Set(["household", "assumptions", "scenarios", "features"]);
/** A reset is queued with these saves, so the save that follows it cannot overtake the delete. */
const RESET_QUEUE = "household";
/** Browsers cap the bytes a request may carry after the page is gone. */
const KEEPALIVE_LIMIT = 60_000;

/** The entityKeys persisted to the backend (mirror the /api/planner paths). */
export const SERVER_KEYS: ReadonlySet<string> = new Set([
  "household",
  "assumptions",
  "scenarios",
  "features",
  "ui",
  "expense-history",
  // #138 — the locked plan baseline (a JSON blob; server stores it in the userUiPrefs.prefs
  // blob, no new table). hydrateAll GETs it on boot like the others.
  "plan-baseline",
]);

const DEFAULT_DEBOUNCE_MS = 1500;
// gh #37 follow-up: when a flush keeps failing (backend down), the key is re-queued
// indefinitely (dropping it = the silent data loss this bug is about) — but on a
// CAPPED exponential backoff with jitter so a persistent outage is retried at a sane
// cadence (not a fixed ~1.5s hammer). A fresh user set() or a successful flush resets
// the backoff to prompt-retry.
const DEFAULT_REQUEUE_BASE_MS = 2000;
const DEFAULT_REQUEUE_MAX_MS = 30_000;
const MAX_INLINE_RETRIES = 2; // in-call quick retries before re-queueing (3 attempts total)

export interface ServerAdapterOptions {
  /** Backend origin, e.g. "http://localhost:3100". "" = same-origin. */
  baseUrl?: string;
  /** Injectable fetch (tests). Defaults to the global fetch. */
  fetchImpl?: typeof fetch;
  /** Per-key debounce window (ms). Default 1500. */
  debounceMs?: number;
  /** Re-queue backoff base (ms) after inline retries exhaust. Default 2000. */
  requeueBaseMs?: number;
  /** Re-queue backoff ceiling (ms) — the cap on exponential growth. Default 30000. */
  requeueMaxMs?: number;
  /** Injectable RNG for backoff jitter (tests). Defaults to Math.random. */
  rng?: () => number;
  /** Send the x-dev-bypass header (dev only). */
  devBypass?: boolean;
  /** Called when a debounced flush fails (after logging). */
  onFlushError?: (key: string, err: unknown) => void;
  /** Called whenever the saving/saved/failed state of the user's changes moves. */
  onStatus?: (status: SaveStatus) => void;
}

export class ServerAdapter implements StorageAdapter {
  private readonly cache = new Map<string, unknown>();
  private readonly timers = new Map<string, ReturnType<typeof setTimeout>>();
  /** Per-key consecutive re-queue count, driving the capped backoff (gh #37 follow-up). */
  private readonly requeueAttempts = new Map<string, number>();
  private readonly localFallback: LocalStorageAdapter;
  private readonly fetchImpl: typeof fetch;
  private readonly baseUrl: string;
  private readonly debounceMs: number;
  private readonly requeueBaseMs: number;
  private readonly requeueMaxMs: number;
  private readonly rng: () => number;
  private readonly devBypass: boolean;
  private readonly onFlushError?: (key: string, err: unknown) => void;
  private readonly onStatus?: (status: SaveStatus) => void;
  /** The server revision each copy came from; no entry = the server sent none. */
  private readonly revisions = new Map<string, string>();
  /** One save at a time per key, so a save never races the one that moves its revision. */
  private readonly inflight = new Map<string, Promise<void>>();
  private readonly failed = new Set<string>();
  private readonly conflicted = new Set<string>();
  private leaving = false;
  /** Bodies sent without a readable answer; any of them may have been saved. */
  private readonly unconfirmed = new Map<string, string[]>();
  /** Moves on a reset, so the answer to an older save is ignored. */
  private generation = 0;
  private abandoned = false;
  /** A reset the server has not confirmed; no household save may go ahead of it. */
  private resetPending = false;
  private resetting?: Promise<void>;

  constructor(userId: string, opts: ServerAdapterOptions = {}) {
    this.localFallback = new LocalStorageAdapter(userId);
    this.baseUrl = opts.baseUrl ?? "";
    this.fetchImpl = opts.fetchImpl ?? globalThis.fetch.bind(globalThis);
    this.debounceMs = opts.debounceMs ?? DEFAULT_DEBOUNCE_MS;
    this.requeueBaseMs = opts.requeueBaseMs ?? DEFAULT_REQUEUE_BASE_MS;
    this.requeueMaxMs = opts.requeueMaxMs ?? DEFAULT_REQUEUE_MAX_MS;
    this.rng = opts.rng ?? Math.random;
    this.devBypass = opts.devBypass ?? false;
    this.onFlushError = opts.onFlushError;
    this.onStatus = opts.onStatus;
  }

  // ---------- StorageAdapter (synchronous) ----------

  get<T>(key: string): T | null {
    if (!SERVER_KEYS.has(key)) return this.localFallback.get<T>(key);
    return this.cache.has(key) ? (this.cache.get(key) as T) : null;
  }

  set<T>(key: string, value: T): void {
    if (!SERVER_KEYS.has(key)) {
      this.localFallback.set(key, value);
      return;
    }
    this.cache.set(key, value);
    // After a conflict only a reload can save this document; retrying would overwrite.
    if (!this.conflicted.has(key)) this.scheduleFlush(key);
    this.emitStatus();
  }

  remove(key: string): void {
    if (!SERVER_KEYS.has(key)) {
      this.localFallback.remove(key);
      return;
    }
    // No per-key server DELETE endpoint (the API exposes DELETE /all only, mapped
    // to clearForCurrentUser). remove() is not invoked on server keys in
    // production (only in tests) — drop the cache entry + cancel any pending flush.
    this.cache.delete(key);
    this.cancelTimer(key);
    this.requeueAttempts.delete(key);
  }

  clearForCurrentUser(): void {
    for (const t of this.timers.values()) clearTimeout(t);
    this.timers.clear();
    this.requeueAttempts.clear();
    this.cache.clear();
    this.failed.clear();
    this.conflicted.clear();
    this.unconfirmed.clear();
    this.generation++;
    this.resetPending = true;
    this.localFallback.clearForCurrentUser();
    for (const k of this.revisions.keys()) this.revisions.set(k, "none");
    this.enqueue(RESET_QUEUE, () => this.runReset());
  }

  // ---------- Async boot seam ----------

  /**
   * Warm the cache with the 6 server keys via concurrent GETs. Awaited in
   * main.ts BEFORE mount so every subsequent store get() is a sync cache read.
   * Rejects if any GET fails — main.ts catches and falls back to localStorage.
   */
  async hydrateAll(): Promise<void> {
    const keys = [...SERVER_KEYS];
    const values = await Promise.all(keys.map((k) => this.fetchKey(k)));
    keys.forEach((k, i) => {
      if (values[i] !== null && values[i] !== undefined) this.cache.set(k, values[i]);
    });
  }

  /** Flush every pending key immediately (Phase 2 sendBeacon-on-unload hook). */
  async flushAllPending(): Promise<void> {
    const keys = [...this.timers.keys()];
    for (const key of keys) this.cancelTimer(key);
    await Promise.all([...keys.map((k) => this.flush(k)), ...this.inflight.values()]);
  }

  /** The page is being hidden or closed: send what is waiting, in requests that outlive it. */
  flushOnHide(): void {
    this.leaving = true;
    void this.flushAllPending().finally(() => (this.leaving = false));
  }

  /** True while a change has not reached the server. */
  hasUnsaved(): boolean {
    return this.conflicted.size > 0 || this.timers.size > 0 || this.inflight.size > 0 || this.failed.size > 0;
  }

  /** True when closing the page now would lose something the user typed. */
  needsLeaveWarning(): boolean {
    if (this.abandoned) return false;
    // "ui" holds view settings, written while pages load; losing one is not worth a prompt.
    const waiting = (keys: Iterable<string>) => [...keys].some((k) => k !== "ui");
    return (
      this.conflicted.size > 0 || waiting(this.timers.keys()) || waiting(this.inflight.keys()) || waiting(this.failed)
    );
  }

  /** The user chose to leave (reload after a conflict, sign out): do not warn again. */
  abandon(): void {
    this.abandoned = true;
  }

  // ---------- internals ----------

  private async fetchKey(key: string): Promise<unknown> {
    const res = await this.request("GET", `/api/planner/${key}`);
    if (!res.ok) throw new Error(`hydrate ${key} failed: HTTP ${res.status}`);
    const revision = REVISIONED_KEYS.has(key) ? res.headers?.get("x-revision") : null;
    if (revision) this.revisions.set(key, revision);
    const body = (await res.json()) as { success?: boolean; data?: unknown };
    return body?.data ?? null;
  }

  /** User-initiated flush (a fresh set()): debounce window, and RESET the backoff. */
  private scheduleFlush(key: string): void {
    this.requeueAttempts.delete(key);
    this.armTimer(key, this.debounceMs);
  }

  /** Failed-flush re-queue: capped exponential backoff + jitter (gh #37 follow-up). */
  private scheduleRequeue(key: string): void {
    const n = (this.requeueAttempts.get(key) ?? 0) + 1;
    this.requeueAttempts.set(key, n);
    this.armTimer(key, this.requeueDelay(n));
  }

  /** delay = min(base · 2^(n-1), max) ± up-to-20% jitter, floored at 0. */
  private requeueDelay(attempt: number): number {
    const exp = Math.min(attempt - 1, 30); // guard 2**hugeNumber on a long outage
    const capped = Math.min(this.requeueBaseMs * 2 ** exp, this.requeueMaxMs);
    const jitter = capped * 0.2 * (this.rng() * 2 - 1);
    return Math.max(0, Math.round(capped + jitter));
  }

  private armTimer(key: string, delay: number): void {
    this.cancelTimer(key);
    this.timers.set(
      key,
      setTimeout(() => {
        this.timers.delete(key);
        void this.flush(key);
      }, delay),
    );
  }

  private cancelTimer(key: string): void {
    const t = this.timers.get(key);
    if (t) {
      clearTimeout(t);
      this.timers.delete(key);
    }
  }

  /**
   * Flush one key's cached value to the backend. Public for tests.
   *
   * On failure: retry with backoff, then RE-QUEUE (re-schedule) the key so the
   * value is NOT silently lost — the cache still holds the latest value and a
   * later backend recovery re-persists it (gh #37: a dropped flush previously
   * left the UI showing rows the server never saved → silent data loss on
   * reload). Never throws into the synchronous store mutation that triggered it.
   *
   * Saves of one key run one after another. A queued save sends whatever the cache
   * holds when its turn comes, so no edit is skipped.
   */
  flush(key: string): Promise<void> {
    return this.enqueue(key, () => this.send(key));
  }

  private enqueue(key: string, job: () => Promise<void>): Promise<void> {
    const before = this.inflight.get(key);
    const run = (before ? before.then(job) : job()).finally(() => {
      if (this.inflight.get(key) === run) this.inflight.delete(key);
      this.emitStatus();
    });
    this.inflight.set(key, run);
    this.emitStatus();
    return run;
  }

  private async send(key: string, attempt = 0): Promise<void> {
    // Nothing is saved ahead of an unconfirmed reset: the reset would erase it afterwards.
    if (this.resetPending) {
      await this.runReset();
      if (this.resetPending) {
        if (this.cache.has(key)) this.scheduleRequeue(key);
        return;
      }
    }
    if (!this.cache.has(key)) return;
    if (this.conflicted.has(key)) return;
    const generation = this.generation;
    const value = this.cache.get(key);
    const sent = REVISIONED_KEYS.has(key) ? JSON.stringify(value) : undefined;
    try {
      const res = await this.request("PUT", `/api/planner/${key}`, value, key);
      if (generation !== this.generation) return;
      if (res.status === 409 && REVISIONED_KEYS.has(key)) {
        // The revision may have moved because of an earlier save of ours whose answer was lost.
        const adopted = await this.adoptLostSave(key);
        if (generation !== this.generation) return;
        if (adopted) return this.send(key, attempt);
        this.conflicted.add(key);
        this.failed.delete(key);
        this.cancelTimer(key);
        this.onFlushError?.(key, new Error(`${key} changed elsewhere`));
        return;
      }
      if (!res.ok) throw new Error(`PUT ${key} -> HTTP ${res.status}`);
      if (this.revisions.has(key)) await this.takeRevision(key, res);
      // Success — clear any accumulated backoff so the next failure starts fresh.
      this.requeueAttempts.delete(key);
      this.failed.delete(key);
    } catch (err) {
      // The key may have been cleared (clearForCurrentUser/remove) while the PUT was
      // in flight — if so there is nothing left to retry or re-queue.
      if (!this.cache.has(key) || generation !== this.generation) return;
      const held = this.unconfirmed.get(key) ?? [];
      if (sent !== undefined && !held.includes(sent)) {
        this.unconfirmed.set(key, [...held.slice(-4), sent]);
      }
      if (attempt < MAX_INLINE_RETRIES) {
        await this.sleep(300 * 3 ** attempt); // 300ms, 900ms inline backoff
        return this.send(key, attempt + 1);
      }
      // Inline retries exhausted. The cache still holds the value — DO NOT drop it.
      // Re-queue on a CAPPED exponential backoff so a sustained outage is retried at a
      // sane cadence (not a fixed hammer) yet never silently lost (gh #37 + follow-up).
      this.failed.add(key);
      this.onFlushError?.(key, err);
      // eslint-disable-next-line no-console
      console.warn(
        `[ServerAdapter] flush of "${key}" failed after ${MAX_INLINE_RETRIES + 1} attempts — re-queued (backoff)`,
        err,
      );
      this.scheduleRequeue(key);
    }
  }

  /** The revision a successful save left on the server. */
  private async takeRevision(key: string, res: Response): Promise<void> {
    const body = (await res.json()) as { data?: { revision?: string; updatedAt?: string } };
    const revision = body?.data?.revision ?? body?.data?.updatedAt;
    if (revision) this.revisions.set(key, revision);
    this.unconfirmed.delete(key);
  }

  /**
   * Offer the server each body it may already hold, newest first. With an old revision the server
   * accepts one only if it matches what is stored, and then writes nothing and names the revision.
   */
  private async adoptLostSave(key: string): Promise<boolean> {
    const generation = this.generation;
    for (const body of [...(this.unconfirmed.get(key) ?? [])].reverse()) {
      const res = await this.request("PUT", `/api/planner/${key}`, JSON.parse(body), key);
      if (res.status === 409) continue;
      if (!res.ok) throw new Error(`PUT ${key} -> HTTP ${res.status}`);
      if (generation !== this.generation) return false;
      await this.takeRevision(key, res);
      return true;
    }
    return false;
  }

  /** One reset request at a time, however many saves are waiting on it. */
  private runReset(): Promise<void> {
    this.resetting ??= this.deleteAll().finally(() => (this.resetting = undefined));
    return this.resetting;
  }

  /** Reset: erase the server copy. Until it succeeds it shows as "not saved" and is retried. */
  private async deleteAll(attempt = 0): Promise<void> {
    if (!this.resetPending) return;
    try {
      const res = await this.request("DELETE", "/api/planner/all");
      if (!res.ok) throw new Error(`DELETE /all -> HTTP ${res.status}`);
      this.resetPending = false;
      this.failed.delete("reset");
      this.requeueAttempts.delete(RESET_QUEUE);
    } catch (err) {
      if (attempt < MAX_INLINE_RETRIES) {
        await this.sleep(300 * 3 ** attempt);
        return this.deleteAll(attempt + 1);
      }
      this.failed.add("reset");
      this.onFlushError?.("/api/planner/all", err);
      // eslint-disable-next-line no-console
      console.warn("[ServerAdapter] DELETE /api/planner/all failed, will retry", err);
      this.scheduleRequeue(RESET_QUEUE);
    }
  }

  /** True while the server has not confirmed a reset. */
  isResetPending(): boolean {
    return this.resetPending;
  }

  private emitStatus(): void {
    this.onStatus?.(
      this.conflicted.size > 0
        ? "conflict"
        : this.failed.size > 0
          ? "error"
          : this.timers.size > 0 || this.inflight.size > 0
            ? "saving"
            : "saved",
    );
  }

  private sleep(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  private request(method: string, path: string, body?: unknown, key?: string): Promise<Response> {
    const headers: Record<string, string> = {};
    if (body !== undefined) headers["content-type"] = "application/json";
    if (this.devBypass) headers["x-dev-bypass"] = "true";
    const revision = method === "PUT" && key !== undefined ? this.revisions.get(key) : undefined;
    if (revision !== undefined) headers["x-expected-revision"] = revision;
    const payload = body !== undefined ? JSON.stringify(body) : undefined;
    return this.fetchImpl(`${this.baseUrl}${path}`, {
      method,
      headers,
      credentials: "include",
      body: payload,
      // A reset is followed by a page load at once, so its DELETE must outlive the page too.
      ...((this.leaving || method === "DELETE") && (payload?.length ?? 0) < KEEPALIVE_LIMIT
        ? { keepalive: true }
        : {}),
    });
  }
}
