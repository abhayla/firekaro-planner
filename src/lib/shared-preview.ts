/**
 * A shared quick-result link is someone else's plan. It opens on an in-memory store, so nothing
 * the visitor has saved is read or changed unless they choose to use the shared answers.
 */
import { setAdapter, type StorageAdapter } from "@/lib/storage-adapter";
import { decodeQuickAnswers } from "@/lib/quick-share";
import type { QuickAnswersDraft } from "@/types/quick-number";

const CHOSEN = "useSharedAnswers";

export class MemoryAdapter implements StorageAdapter {
  private readonly values = new Map<string, string>();
  get<T>(key: string): T | null {
    const raw = this.values.get(key);
    return raw === undefined ? null : (JSON.parse(raw) as T);
  }
  set<T>(key: string, value: T): void {
    this.values.set(key, JSON.stringify(value));
  }
  remove(key: string): void {
    this.values.delete(key);
  }
  clearForCurrentUser(): void {
    this.values.clear();
  }
}

let previewing = false;
export const isSharedPreview = () => previewing;

/** Call before the app mounts. True when the page opened is a shared result. */
export function installSharedPreview(
  location: { pathname: string; search: string },
  historyState: unknown,
  base = "/",
): boolean {
  previewing = false;
  // The router matches paths in any capitals, so this must too; no other path counts.
  const path = location.pathname.replace(/\/$/, "").toLowerCase();
  if (path !== `${base}quick`.toLowerCase()) return false;
  if ((historyState as Record<string, unknown> | null)?.[CHOSEN]) return false;
  if (!decodeQuickAnswers(new URLSearchParams(location.search).get("r") ?? undefined)) return false;
  setAdapter(new MemoryAdapter());
  previewing = true;
  return true;
}

/** Reloads onto the visitor's own store, carrying the answers they chose to keep. */
export function useSharedAnswers(answers: QuickAnswersDraft): void {
  // History state, not the address, so that no link can make this choice for anyone.
  window.history.replaceState(
    { ...window.history.state, [CHOSEN]: JSON.stringify(answers) },
    "",
  );
  window.location.reload();
}

/** The answers chosen before the reload, once. */
export function takeChosenAnswers(): QuickAnswersDraft | null {
  const raw = window.history.state?.[CHOSEN];
  if (typeof raw !== "string") return null;
  window.history.replaceState({ ...window.history.state, [CHOSEN]: undefined }, "");
  return JSON.parse(raw) as QuickAnswersDraft;
}
