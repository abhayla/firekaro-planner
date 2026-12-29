import { useUiStore } from "@/stores/ui";

/**
 * #44 — the CLIENT-side counters: the two /quick funnel steps, visits and completed calculations
 * on the listed public pages, and free-tool clicks on the sign-in screen. The other three are derived server-side
 * (server/src/lib/activation-triggers.ts) because only the server can tell a first /me from a
 * tenth, or a first write from a refresh.
 *
 * FIRE-AND-FORGET, ALWAYS. A counter must never delay, block, or break the screen it counts, so
 * every call here swallows its own failure. `keepalive` lets the POST survive the navigation that
 * often follows the event.
 */

export type ClientActivationEvent =
  | "quick_opened"
  | "quick_completed"
  | "page_viewed"
  | "calculation_completed"
  | "signin_tool_clicked";

function apiBase(): string {
  return import.meta.env.VITE_API_BASE_URL ?? "";
}

/** True when the app is talking to a real backend at all (the demo path has nowhere to POST). */
export function countersEnabled(): boolean {
  return (
    import.meta.env.VITE_USE_SERVER_ADAPTER === "on" ||
    import.meta.env.VITE_USE_SERVER_ADAPTER === "true"
  );
}

/** Build the POST body. Exported so the shape is testable without a network. */
export function eventBody(
  event: ClientActivationEvent,
  anonId: string,
  page?: string,
): { event: string; anonId: string; page?: string } {
  return page ? { event, anonId, page } : { event, anonId };
}

/**
 * Report one funnel event. Never throws, never awaits anything the caller cares about — the
 * returned promise resolves to whether the POST was accepted, for tests only.
 */
export async function reportActivationEvent(
  event: ClientActivationEvent,
  anonId: string,
  page?: string,
): Promise<boolean> {
  if (!countersEnabled() || !anonId || isCrawler(globalThis.navigator?.userAgent ?? "")) return false;
  try {
    const res = await fetch(`${apiBase()}/api/events`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      credentials: "include",
      keepalive: true,
      // A share link carries figures in its query string; do not repeat it in the Referer header.
      referrerPolicy: "origin",
      body: JSON.stringify(eventBody(event, anonId, page)),
    });
    return res.ok;
  } catch {
    // A dropped counter is invisible to the user by design; it must stay that way.
    return false;
  }
}

/** Crawlers render the page too; they are not visitors. */
export function isCrawler(userAgent: string): boolean {
  return /(?<!cu)bot\b|crawl|spider|slurp|lighthouse/i.test(userAgent);
}

/** The page the visitor is on has already had its calculation counted. */
let calculationCounted = false;

function reportPageEvent(
  event: "page_viewed" | "calculation_completed" | "signin_tool_clicked",
  page: string,
): void {
  if (!countersEnabled()) return;
  const ui = useUiStore();
  ui.hydrate();
  void reportActivationEvent(event, ui.ensureAnonId(), page);
}

/** Called by the router on every arrival at a listed public page. */
export function reportPageView(page: string): void {
  calculationCounted = false;
  reportPageEvent("page_viewed", page);
}

/**
 * Call when the visitor gets a result from their OWN input (not the pre-filled example). Counts once
 * per visit to the page, so it is safe to call on every recalculation.
 */
export function reportCalculation(page: string): void {
  if (calculationCounted) return;
  calculationCounted = true;
  reportPageEvent("calculation_completed", page);
}

/** Call when a free tool is opened from the sign-in screen; `page` is the tool clicked. */
export function reportSigninToolClick(page: string): void {
  reportPageEvent("signin_tool_clicked", page);
}
