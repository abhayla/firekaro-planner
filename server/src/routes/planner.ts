import { Hono } from "hono";
import { z } from "zod";
import { Prisma } from "@prisma/client";
import { householdSchema } from "@planner/types/household";
import { authMiddleware } from "../middleware/auth";
import { apiSuccess, apiError, ErrorCode } from "../lib/api-utils";
import { logger } from "../lib/logger";
import { prisma } from "../lib/prisma";
import {
  readHousehold,
  applyHouseholdPlan,
  householdRevision,
  HouseholdConflictError,
} from "../lib/household-repo";
import { docRevision, saveIfCurrent } from "../lib/doc-revision";
import { mapAssumptionsRow, buildAssumptionsWriteData } from "../lib/planner-read";
import { diffHousehold, isNoopPlan } from "../lib/household-diff";
import { onAuthenticatedMe, onPlannerDocumentWrite } from "../lib/activation-triggers";
import { retryWriteConflict } from "../lib/retry-write-conflict";
import {
  scenariosBodySchema,
  featuresBodySchema,
  uiBodySchema,
  quickPrefsSchema,
  expenseHistoryBodySchema,
  planBaselineSchema,
  persistedAssumptionsSchema,
} from "../lib/planner-schemas";
import { planToStore } from "../lib/plan-baseline-write";

/**
 * /api/planner — DOCUMENT endpoints (GET+PUT per entityKey), mirroring
 * StorageAdapter.get/set(key) 1:1. NOT granular REST. userId comes from the
 * authenticated session (c.get('userId')), NEVER from the request body.
 *
 * 8 paths: household, assumptions, scenarios, features, ui, expense-history,
 * plan-baseline (GET+PUT each) + DELETE /all + GET /me. The household PUT runs the
 * server-side diff inside one transaction (household-repo + household-diff).
 */

const app = new Hono();
app.use("*", authMiddleware);

// ---------- Zod schemas ----------
// The document-body schemas live in ../lib/planner-schemas.ts (pure, no Hono/Prisma
// imports) so a no-DB, no-app consumer (src/lib/server-schema-parity.spec.ts at the
// repo root) can import them directly. Re-export the two that other modules already
// import from this file (uiBodySchema, quickPrefsSchema — see ui-quick-schema.spec.ts).
export { uiBodySchema, quickPrefsSchema };

// ---------- ownerId refinement (the "Joint" sentinel; NO FK) ----------

/** Validate every ownerId references a member id OR the literal "Joint". */
function validateOwnerRefs(h: z.infer<typeof householdSchema>): string[] {
  const valid = new Set<string>(h.members.map((m) => m.id));
  valid.add("Joint");
  const errors: string[] = [];
  const check = (kind: string, id: string, ownerId: string) => {
    if (!valid.has(ownerId)) errors.push(`${kind} ${id}: ownerId "${ownerId}" is not a member id or "Joint"`);
  };
  for (const b of h.businesses) check("business", b.id, b.ownerId);
  for (const o of h.otherIncome) check("otherIncome", o.id, o.ownerId);
  for (const i of h.investments) check("investment", i.id, i.ownerId);
  for (const l of h.liabilities) check("liability", l.id, l.ownerId);
  return errors;
}

// ============================ household ============================

app.get("/household", async (c) => {
  const userId = c.get("userId");
  try {
    // Read first: a save landing between the two then shows up as a conflict, never as a match.
    const revision = await householdRevision(prisma, userId);
    const household = await readHousehold(prisma, userId);
    c.header("x-revision", revision);
    return apiSuccess(c, household);
  } catch (err) {
    logger.error({ err, userId }, "GET /planner/household failed");
    return apiError(c, "Failed to read household", 500, ErrorCode.INTERNAL_ERROR);
  }
});

app.put("/household", async (c) => {
  const userId = c.get("userId");
  let body: unknown;
  try {
    body = await c.req.json();
  } catch {
    return apiError(c, "Invalid JSON body", 400, ErrorCode.VALIDATION_ERROR);
  }
  const parsed = householdSchema.safeParse(body);
  if (!parsed.success) {
    return apiError(c, `Invalid household: ${parsed.error.message}`, 422, ErrorCode.VALIDATION_ERROR);
  }
  const ownerErrors = validateOwnerRefs(parsed.data);
  if (ownerErrors.length) {
    return apiError(c, `Invalid ownerId refs: ${ownerErrors.join("; ")}`, 422, ErrorCode.VALIDATION_ERROR);
  }
  try {
    const expected = c.req.header("x-expected-revision");
    if (expected !== undefined && expected !== "none" && Number.isNaN(Date.parse(expected))) {
      return apiError(c, "Invalid x-expected-revision", 422, ErrorCode.VALIDATION_ERROR);
    }
    const revision = await householdRevision(prisma, userId);
    const current = await readHousehold(prisma, userId);
    const plan = diffHousehold(current, parsed.data);
    // Nothing to write (also a retry whose first answer was lost): succeed and keep the revision.
    if (current && isNoopPlan(plan)) return apiSuccess(c, { updatedAt: revision });
    const updatedAt = await applyHouseholdPlan(prisma, userId, plan, expected);
    // #44 — any PUT after the account's first write is a `data_refreshed`. Fire-and-forget.
    void onPlannerDocumentWrite(prisma, userId);
    return apiSuccess(c, { updatedAt });
  } catch (err) {
    if (err instanceof HouseholdConflictError) {
      return apiError(c, "Your plan was changed on another device or tab", 409, ErrorCode.CONFLICT);
    }
    logger.error({ err, userId }, "PUT /planner/household failed");
    return apiError(c, "Failed to persist household", 500, ErrorCode.INTERNAL_ERROR);
  }
});

// ---------- revisioned documents (each GET names a revision; a stale PUT is refused) ----------

const CHANGED_ELSEWHERE = "Your plan was changed on another device or tab";

async function readAssumptionsDoc(userId: string) {
  const row = await prisma.userAssumptions.findUnique({ where: { userId } });
  return row ? mapAssumptionsRow(row) : null;
}

async function readScenariosDoc(userId: string) {
  const rows = await prisma.scenario.findMany({
    where: { userId },
    orderBy: [{ docCreatedAt: "asc" }, { entityId: "asc" }],
  });
  if (rows.length === 0) return null; // store seeds defaults on null
  return rows.map((s) => ({
    id: s.entityId,
    name: s.name,
    leverValues: s.leverValues,
    createdAt: Number(s.docCreatedAt),
  }));
}

async function readFeaturesDoc(userId: string) {
  const row = await prisma.userFeatures.findUnique({ where: { userId } });
  return row ? { flags: row.flags, wizardCompleted: row.wizardCompleted } : null;
}

// ============================ assumptions ============================

app.get("/assumptions", async (c) => {
  const userId = c.get("userId");
  try {
    const doc = await readAssumptionsDoc(userId);
    c.header("x-revision", docRevision(doc));
    return apiSuccess(c, doc);
  } catch (err) {
    logger.error({ err, userId }, "GET /planner/assumptions failed");
    return apiError(c, "Failed to read assumptions", 500, ErrorCode.INTERNAL_ERROR);
  }
});

app.put("/assumptions", async (c) => {
  const userId = c.get("userId");
  let body: unknown;
  try {
    body = await c.req.json();
  } catch {
    return apiError(c, "Invalid JSON body", 400, ErrorCode.VALIDATION_ERROR);
  }
  // `persistedAssumptionsSchema`, NOT the canonical frontend schema: the three ADR-0007 income-path
  // knobs have no `user_assumptions` column until #185 step 6. This schema is a plain Zod object
  // (default STRIP mode), so a client sending one of the three is NOT 422'd — it is silently
  // stripped at the parse boundary and never stored. See planner-schemas.ts for the full reasoning.
  const parsed = persistedAssumptionsSchema.safeParse(body);
  if (!parsed.success) {
    return apiError(c, `Invalid assumptions: ${parsed.error.message}`, 422, ErrorCode.VALIDATION_ERROR);
  }
  const data = buildAssumptionsWriteData(parsed.data);
  try {
    const revision = await saveIfCurrent({
      key: `${userId}:assumptions`,
      expected: c.req.header("x-expected-revision"),
      incoming: mapAssumptionsRow(data as unknown as Parameters<typeof mapAssumptionsRow>[0]),
      read: () => readAssumptionsDoc(userId),
      write: () => prisma.userAssumptions.upsert({ where: { userId }, create: { userId, ...data }, update: data }),
    });
    if (revision === null) return apiError(c, CHANGED_ELSEWHERE, 409, ErrorCode.CONFLICT);
    return apiSuccess(c, { revision });
  } catch (err) {
    logger.error({ err, userId }, "PUT /planner/assumptions failed");
    return apiError(c, "Failed to persist assumptions", 500, ErrorCode.INTERNAL_ERROR);
  }
});

// ============================ scenarios ============================

app.get("/scenarios", async (c) => {
  const userId = c.get("userId");
  try {
    const doc = await readScenariosDoc(userId);
    c.header("x-revision", docRevision(doc));
    return apiSuccess(c, doc);
  } catch (err) {
    logger.error({ err, userId }, "GET /planner/scenarios failed");
    return apiError(c, "Failed to read scenarios", 500, ErrorCode.INTERNAL_ERROR);
  }
});

app.put("/scenarios", async (c) => {
  const userId = c.get("userId");
  let body: unknown;
  try {
    body = await c.req.json();
  } catch {
    return apiError(c, "Invalid JSON body", 400, ErrorCode.VALIDATION_ERROR);
  }
  const parsed = scenariosBodySchema.safeParse(body);
  if (!parsed.success) {
    return apiError(c, `Invalid scenarios: ${parsed.error.message}`, 422, ErrorCode.VALIDATION_ERROR);
  }
  const incoming = parsed.data;
  try {
    const write = () => prisma.$transaction(async (tx) => {
      const existing = await tx.scenario.findMany({ where: { userId }, select: { entityId: true } });
      const incomingIds = new Set(incoming.map((s) => s.id));
      const toDelete = existing.filter((e) => !incomingIds.has(e.entityId)).map((e) => e.entityId);
      if (toDelete.length) {
        await tx.scenario.deleteMany({ where: { userId, entityId: { in: toDelete } } });
      }
      for (const s of incoming) {
        const data = {
          userId,
          entityId: s.id,
          name: s.name,
          leverValues: s.leverValues as Prisma.InputJsonValue,
          docCreatedAt: BigInt(s.createdAt),
        };
        await tx.scenario.upsert({
          where: { userId_entityId: { userId, entityId: s.id } },
          create: data,
          update: { name: s.name, leverValues: s.leverValues as Prisma.InputJsonValue, docCreatedAt: BigInt(s.createdAt) },
        });
      }
    });
    const revision = await saveIfCurrent({
      key: `${userId}:scenarios`,
      expected: c.req.header("x-expected-revision"),
      incoming: incoming.length
        ? [...incoming].sort((a, b) => a.createdAt - b.createdAt || (a.id < b.id ? -1 : 1))
        : null,
      read: () => readScenariosDoc(userId),
      write,
    });
    if (revision === null) return apiError(c, CHANGED_ELSEWHERE, 409, ErrorCode.CONFLICT);
    return apiSuccess(c, { count: incoming.length, revision });
  } catch (err) {
    logger.error({ err, userId }, "PUT /planner/scenarios failed");
    return apiError(c, "Failed to persist scenarios", 500, ErrorCode.INTERNAL_ERROR);
  }
});

// ============================ features ============================

app.get("/features", async (c) => {
  const userId = c.get("userId");
  try {
    const doc = await readFeaturesDoc(userId);
    c.header("x-revision", docRevision(doc));
    return apiSuccess(c, doc && { ...doc, userId });
  } catch (err) {
    logger.error({ err, userId }, "GET /planner/features failed");
    return apiError(c, "Failed to read features", 500, ErrorCode.INTERNAL_ERROR);
  }
});

app.put("/features", async (c) => {
  const userId = c.get("userId");
  let body: unknown;
  try {
    body = await c.req.json();
  } catch {
    return apiError(c, "Invalid JSON body", 400, ErrorCode.VALIDATION_ERROR);
  }
  const parsed = featuresBodySchema.safeParse(body);
  if (!parsed.success) {
    return apiError(c, `Invalid features: ${parsed.error.message}`, 422, ErrorCode.VALIDATION_ERROR);
  }
  const data = {
    flags: parsed.data.flags as Prisma.InputJsonValue,
    wizardCompleted: parsed.data.wizardCompleted,
  };
  try {
    const revision = await saveIfCurrent({
      key: `${userId}:features`,
      expected: c.req.header("x-expected-revision"),
      incoming: { flags: parsed.data.flags, wizardCompleted: parsed.data.wizardCompleted },
      read: () => readFeaturesDoc(userId),
      write: () => prisma.userFeatures.upsert({ where: { userId }, create: { userId, ...data }, update: data }),
    });
    if (revision === null) return apiError(c, CHANGED_ELSEWHERE, 409, ErrorCode.CONFLICT);
    return apiSuccess(c, { revision });
  } catch (err) {
    logger.error({ err, userId }, "PUT /planner/features failed");
    return apiError(c, "Failed to persist features", 500, ErrorCode.INTERNAL_ERROR);
  }
});

// ============================ ui ============================

app.get("/ui", async (c) => {
  const userId = c.get("userId");
  try {
    const row = await prisma.userUiPrefs.findUnique({ where: { userId } });
    if (!row) return apiSuccess(c, null);
    return apiSuccess(c, row.prefs);
  } catch (err) {
    logger.error({ err, userId }, "GET /planner/ui failed");
    return apiError(c, "Failed to read ui prefs", 500, ErrorCode.INTERNAL_ERROR);
  }
});

app.put("/ui", async (c) => {
  const userId = c.get("userId");
  let body: unknown;
  try {
    body = await c.req.json();
  } catch {
    return apiError(c, "Invalid JSON body", 400, ErrorCode.VALIDATION_ERROR);
  }
  const parsed = uiBodySchema.safeParse(body);
  if (!parsed.success) {
    return apiError(c, `Invalid ui prefs: ${parsed.error.message}`, 422, ErrorCode.VALIDATION_ERROR);
  }
  try {
    // MERGE, not wholesale replace: the prefs blob ALSO carries the #138 `planBaseline` sub-key
    // (written by the dedicated /plan-baseline endpoint). A wholesale replace from the ui store —
    // which doesn't know about planBaseline — would silently strip it. Overlay the incoming ui
    // fields onto the existing prefs so a co-resident sub-blob survives. The read-modify-write runs
    // in a SERIALIZABLE transaction so a concurrent /plan-baseline write to the same row can't
    // lost-update (the ServerAdapter flushes keys independently — code-reviewer H2).
    const saved = await retryWriteConflict(() =>
      prisma.$transaction(
        async (tx) => {
          const existing = await tx.userUiPrefs.findUnique({ where: { userId } });
          const existingPrefs = (existing?.prefs as Record<string, unknown> | null) ?? {};
          const merged = { ...existingPrefs, ...parsed.data } as Prisma.InputJsonValue;
          return tx.userUiPrefs.upsert({ where: { userId }, create: { userId, prefs: merged }, update: { prefs: merged } });
        },
        { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
      ),
    );
    return apiSuccess(c, { updatedAt: saved.updatedAt });
  } catch (err) {
    logger.error({ err, userId }, "PUT /planner/ui failed");
    return apiError(c, "Failed to persist ui prefs", 500, ErrorCode.INTERNAL_ERROR);
  }
});

// ============================ plan-baseline (#138) ============================

app.get("/plan-baseline", async (c) => {
  const userId = c.get("userId");
  try {
    const row = await prisma.userUiPrefs.findUnique({ where: { userId } });
    const prefs = (row?.prefs as Record<string, unknown> | null) ?? {};
    return apiSuccess(c, prefs.planBaseline ?? null);
  } catch (err) {
    logger.error({ err, userId }, "GET /planner/plan-baseline failed");
    return apiError(c, "Failed to read plan baseline", 500, ErrorCode.INTERNAL_ERROR);
  }
});

app.put("/plan-baseline", async (c) => {
  const userId = c.get("userId");
  let body: unknown;
  try {
    body = await c.req.json();
  } catch {
    return apiError(c, "Invalid JSON body", 400, ErrorCode.VALIDATION_ERROR);
  }
  const parsed = planBaselineSchema.safeParse(body);
  if (!parsed.success) {
    return apiError(c, `Invalid plan baseline: ${parsed.error.message}`, 422, ErrorCode.VALIDATION_ERROR);
  }
  try {
    // Read-modify-write the prefs blob so the ui sub-fields (isFamilyView/currentFY/…) survive.
    // SERIALIZABLE so a concurrent /ui write to the same row can't lost-update the baseline (H2).
    const saved = await retryWriteConflict(() =>
      prisma.$transaction(
        async (tx) => {
          const existing = await tx.userUiPrefs.findUnique({ where: { userId } });
          const existingPrefs = (existing?.prefs as Record<string, unknown> | null) ?? {};
          const planBaseline = planToStore(existingPrefs.planBaseline, parsed.data);
          const merged = { ...existingPrefs, planBaseline } as Prisma.InputJsonValue;
          return tx.userUiPrefs.upsert({ where: { userId }, create: { userId, prefs: merged }, update: { prefs: merged } });
        },
        { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
      ),
    );
    return apiSuccess(c, { updatedAt: saved.updatedAt });
  } catch (err) {
    logger.error({ err, userId }, "PUT /planner/plan-baseline failed");
    return apiError(c, "Failed to persist plan baseline", 500, ErrorCode.INTERNAL_ERROR);
  }
});

// ============================ expense-history ============================

app.get("/expense-history", async (c) => {
  const userId = c.get("userId");
  try {
    const rows = await prisma.expenseSnapshot.findMany({
      where: { userId },
      orderBy: { period: "asc" },
    });
    const snapshots = rows.map((s) => ({
      period: s.period,
      fy: s.fy,
      capturedAt: s.capturedAt,
      totalAnnual: s.totalAnnual,
      byBucket: s.byBucket,
      fireTargetYear: s.fireTargetYear ?? undefined,
      fireNumber: s.fireNumber ?? undefined,
      netWorth: s.netWorth ?? undefined,
      method: s.method ?? undefined,
    }));
    return apiSuccess(c, snapshots);
  } catch (err) {
    logger.error({ err, userId }, "GET /planner/expense-history failed");
    return apiError(c, "Failed to read expense history", 500, ErrorCode.INTERNAL_ERROR);
  }
});

app.put("/expense-history", async (c) => {
  const userId = c.get("userId");
  let body: unknown;
  try {
    body = await c.req.json();
  } catch {
    return apiError(c, "Invalid JSON body", 400, ErrorCode.VALIDATION_ERROR);
  }
  const parsed = expenseHistoryBodySchema.safeParse(body);
  if (!parsed.success) {
    return apiError(c, `Invalid expense history: ${parsed.error.message}`, 422, ErrorCode.VALIDATION_ERROR);
  }
  const incoming = parsed.data;
  try {
    // Reconcile by (userId, period) — the snapshot de-dup key (NOT by id).
    await prisma.$transaction(async (tx) => {
      const existing = await tx.expenseSnapshot.findMany({ where: { userId }, select: { period: true } });
      const incomingPeriods = new Set(incoming.map((s) => s.period));
      const toDelete = existing.filter((e) => !incomingPeriods.has(e.period)).map((e) => e.period);
      if (toDelete.length) {
        await tx.expenseSnapshot.deleteMany({ where: { userId, period: { in: toDelete } } });
      }
      for (const s of incoming) {
        const data = {
          userId,
          period: s.period,
          fy: s.fy,
          capturedAt: s.capturedAt,
          totalAnnual: s.totalAnnual,
          byBucket: s.byBucket as Prisma.InputJsonValue,
          fireTargetYear: s.fireTargetYear ?? null,
          fireNumber: s.fireNumber ?? null,
          netWorth: s.netWorth ?? null,
          method: s.method ?? null,
        };
        await tx.expenseSnapshot.upsert({
          where: { userId_period: { userId, period: s.period } },
          create: data,
          update: data,
        });
      }
    });
    return apiSuccess(c, { count: incoming.length });
  } catch (err) {
    logger.error({ err, userId }, "PUT /planner/expense-history failed");
    return apiError(c, "Failed to persist expense history", 500, ErrorCode.INTERNAL_ERROR);
  }
});

// ============================ all (clearForCurrentUser) ============================

app.delete("/all", async (c) => {
  const userId = c.get("userId");
  try {
    await prisma.$transaction([
      prisma.liabilityCoBorrower.deleteMany({ where: { userId } }),
      prisma.member.deleteMany({ where: { userId } }),
      prisma.business.deleteMany({ where: { userId } }),
      prisma.otherIncomeLine.deleteMany({ where: { userId } }),
      prisma.investment.deleteMany({ where: { userId } }),
      prisma.liability.deleteMany({ where: { userId } }),
      prisma.insurancePolicy.deleteMany({ where: { userId } }),
      prisma.recurringExpenseLine.deleteMany({ where: { userId } }),
      prisma.plannedFutureLine.deleteMany({ where: { userId } }),
      prisma.estateChecklistItem.deleteMany({ where: { userId } }),
      prisma.expenseSnapshot.deleteMany({ where: { userId } }),
      prisma.householdConfig.deleteMany({ where: { userId } }),
      prisma.userAssumptions.deleteMany({ where: { userId } }),
      prisma.scenario.deleteMany({ where: { userId } }),
      prisma.userFeatures.deleteMany({ where: { userId } }),
      prisma.userUiPrefs.deleteMany({ where: { userId } }),
    ]);
    return apiSuccess(c, { cleared: true });
  } catch (err) {
    logger.error({ err, userId }, "DELETE /planner/all failed");
    return apiError(c, "Failed to clear user data", 500, ErrorCode.INTERNAL_ERROR);
  }
});

// ============================ me ============================

app.get("/me", (c) => {
  // #44 — the first authenticated request any signed-in client makes is where `signed_up` and
  // `returned_7d` are derived from the account's own createdAt. Fire-and-forget: the counter must
  // never delay or fail /me, which every boot awaits before mount.
  void onAuthenticatedMe(prisma, c.get("userId"));
  return apiSuccess(c, c.get("user"));
});

export default app;
