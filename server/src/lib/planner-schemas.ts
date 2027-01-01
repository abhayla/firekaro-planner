import { z } from "zod";
// Relative (not "@planner/...") imports so this file resolves identically from BOTH
// vitest configs — server/vitest.config.ts (which has the "@planner" alias) and the
// root vitest.config.ts (which does not, and must not need one just to prove parity).
import { householdSchema } from "../../../src/types/household";
import { assumptionsSchema } from "../../../src/types/assumptions";

/**
 * Pure Zod schemas for the /api/planner document endpoints — extracted out of
 * routes/planner.ts (T-379-fix) so a no-Hono/no-Prisma consumer (the root
 * `server-schema-parity.spec.ts`) can import them without pulling in the
 * Hono app, the Prisma client, or auth middleware at module-load time.
 *
 * routes/planner.ts re-exports the ones it always exported (uiBodySchema,
 * quickPrefsSchema) and imports the rest for its own route handlers — no
 * behaviour change, pure move.
 */

export const scenarioSchema = z.object({
  id: z.string(),
  name: z.string(),
  leverValues: z.record(z.unknown()),
  createdAt: z.number(),
});
export const scenariosBodySchema = z.array(scenarioSchema);

export const featuresBodySchema = z.object({
  flags: z.record(z.boolean()),
  wizardCompleted: z.boolean(),
  userId: z.string().optional(), // ignored — server uses the session userId
});

// "Since you were away" lifecycle digest baseline — rides inside the `ui` prefs
// Json blob (no migration). Additive + nullable so older ServerAdapter writes and
// the frontend's null default both validate, and the snapshot isn't stripped on PUT.
//
// STRIP-MODE WARNING (T-379-fix, HIGH bug fixed here): z.object() defaults to STRIP
// mode — any key present on the frontend `LifecycleSnapshot` type
// (src/lib/lifecycle-digest.ts) but NOT declared below is silently dropped on PUT,
// even though the frontend read it back as `undefined` with no error. `frameVersion`
// (ADR-0006) was exactly this bug: the frontend types + persisted it, this schema
// never declared it, so every server-adapter round-trip silently lost it. See the
// `server-schema-parity.spec.ts` at the repo root — it enumerates every optional
// field on the frontend type and fails if this schema drops any of them.
export const lifecycleSnapshotSchema = z.object({
  capturedAt: z.string(),
  fireAge: z.number(),
  fireYear: z.number(),
  currentCorpus: z.number(),
  fireNumber: z.number(),
  savingsRatePct: z.number(),
  milestoneBand: z.number(),
  activeNudgeIds: z.array(z.string()),
  monteCarloP50Age: z.number().nullable(),
  // ADR-0006 — the modelling frame this snapshot was captured under. See the
  // matching field + strip-mode warning above.
  frameVersion: z.string().optional(),
  // The release that captured it, and a fingerprint of the user's entries. Stripping either
  // would silence "since you were away" for every signed-in user.
  calcVersion: z.number().optional(),
  inputsKey: z.string().optional(),
});

// T-377 (QN-2) — the Quick-Number metadata blob (frontend SSOT: src/stores/ui.ts QuickPrefs).
// It rides the EXISTING userUiPrefs.prefs JSON row (like lifecycleSnapshot / planBaseline) — no
// Prisma change. It MUST be declared here: uiBodySchema is a strip-mode z.object, so an unknown
// `quick` key would be silently dropped on PUT and the user's gut-feel guess would vanish.
export const quickPrefsSchema = z.object({
  guess: z.number().min(0).optional(),
  completedAt: z.string().optional(),
  createdIds: z.array(z.string()).optional(),
  directPlans: z.boolean().optional(),
  spendFixed: z.boolean().optional(),
  takeHome: z.number().min(0).optional(),
});

export const uiBodySchema = z.object({
  isFamilyView: z.boolean().optional(),
  viewingMemberId: z.string().nullable().optional(),
  currentFY: z.string().optional(),
  lifecycleSnapshot: lifecycleSnapshotSchema.nullable().optional(),
  quick: quickPrefsSchema.nullable().optional(),
  // #44 — the counters' random browser ID. Declared so strip mode keeps it: without it a signed-in
  // visitor got a new ID on every load and was counted as a new visitor each time.
  anonId: z.string().max(64).optional(),
  taxNote: z.enum(["show", "dismissed"]).optional(),
  healthNote: z.enum(["show", "dismissed"]).optional(),
  confirmedStopAges: z.array(z.string().max(80)).max(50).optional(),
});

export const expenseSnapshotSchema = z.object({
  period: z.string(),
  fy: z.string(),
  capturedAt: z.string(),
  totalAnnual: z.number(),
  byBucket: z.record(z.number()),
  fireTargetYear: z.number().optional(),
  fireNumber: z.number().optional(),
  netWorth: z.number().optional(),
  method: z.string().max(32).optional(),
});
export const expenseHistoryBodySchema = z.array(expenseSnapshotSchema);

// #138 — the locked plan baseline (a dedicated entity; SRP, NOT an ExpenseSnapshot extension).
// Stored as a JSON blob inside the userUiPrefs.prefs row under the `planBaseline` key — NO new
// Prisma table / migration (the lifecycleSnapshot precedent), so it never touches the shared schema.
//
// See the STRIP-MODE WARNING on `lifecycleSnapshotSchema` above — `frameVersion` (ADR-0006) had
// the identical bug here: declared on the frontend `PlanBaseline` type, never declared here.
const planFiguresSchema = z.object({
  capturedAt: z.string(),
  fireNumber: z.number(),
  fireAge: z.number(),
  yearsToFire: z.number(),
  netWorth: z.number(),
  monthlyContribution: z.number(),
  annualExpenses: z.number(),
  assumptions: assumptionsSchema, // a copy of the assumptions in force at lock time
  // ADR-0006 — the modelling frame this baseline was captured under. See the
  // matching field + strip-mode warning above.
  frameVersion: z.string().optional(),
  calcVersion: z.number().optional(),
});

export const planBaselineSchema = planFiguresSchema.extend({
  // Progress is measured from here after a calculation change; the locked figures stay as they are.
  rebased: planFiguresSchema.optional(),
});

/**
 * ADR-0006 PARITY — the schema PUT /api/planner/assumptions validates against.
 *
 * The canonical `assumptionsSchema` (frontend, `src/types/assumptions.ts`) declares the ADR-0007 /
 * gh #185 income-path knobs (`salaryGrowthRealPercent`, `salaryGrowthTaperAge`,
 * `expenseGrowthAboveInflationPercent`) because `derive()` and the `Assumptions` TYPE need them.
 * `user_assumptions` has NO column for any of the three — the Prisma migration is step 6 of the
 * #185 spec, deliberately separate because it is the only irreversible step of that goal.
 *
 * A field a route ACCEPTS but cannot STORE is exactly the ADR-0006 bug class: Zod says yes, PUT
 * returns 200, the upsert silently discards it, and GET hands back the research default forever.
 * So the server omits the three from what it accepts. `persistedAssumptionsSchema` is a plain Zod
 * object (default STRIP mode, no `.strict()`), so the route's `safeParse` does NOT 422 a client
 * that sends one of the three — a 422 here would break every `/preferences` save, since the UI
 * sends the full canonical `Assumptions` shape on every PUT. Instead the field is silently
 * STRIPPED at the boundary and never stored (never a false 200 with data loss the client didn't
 * cause — the client's own copy of the value is untouched, only the server round-trip drops it).
 * `/preferences` renders those knobs read-only in server mode (`Preferences.vue`,
 * `isServerMode()`) so the UI never lets a user believe an edit to them was saved.
 *
 * STEP 6 (the columns) re-adds all three here AND to `buildAssumptionsWriteData` +
 * `mapAssumptionsRow` in the same change; the mapping spec's structural check over
 * `persistedAssumptionsSchema.shape` is what forces those to land together.
 */
export const persistedAssumptionsSchema = assumptionsSchema.omit({
  salaryGrowthRealPercent: true,
  salaryGrowthTaperAge: true,
  expenseGrowthAboveInflationPercent: true,
});

export { householdSchema, assumptionsSchema };
