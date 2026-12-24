/**
 * #187 — the PUBLIC route names: reachable with NO session at all.
 *
 * `/login` is where a signed-out visitor is sent; every other public route is a listed page in
 * lib/public-pages.ts. EVERY other route stays gated by the auth guard in ./index.ts. Kept in its
 * own module (no vue-router import) so the invariant spec `router-auth-gate.spec.ts` can assert it
 * without booting a `createWebHistory` router.
 */
import { PUBLIC_PAGES } from "@/lib/public-pages";

export const PUBLIC_ROUTE_NAMES: ReadonlySet<string> = new Set(["login", ...PUBLIC_PAGES.map((p) => p.name)]);

/** True when a signed-out visitor is allowed on this route name. */
export function isPublicRouteName(name: unknown): boolean {
  return PUBLIC_ROUTE_NAMES.has(String(name ?? ""));
}
