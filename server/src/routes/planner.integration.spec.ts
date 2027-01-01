import { describe, it, expect, beforeAll } from "vitest";
import { app } from "../index";
import { readHousehold, applyHouseholdPlan } from "../lib/household-repo";
import { diffHousehold } from "../lib/household-diff";
import { householdSchema } from "@planner/types/household";
import { prisma } from "../lib/prisma";

/**
 * Endpoint integration tests for /api/planner.
 *
 * GATED on a real DATABASE_URL. These hit the live DB (now Supabase
 * `firekaro-planner`) and exercise the full endpoint -> diff engine -> repo ->
 * Prisma path. The gate (RUN_LIVE below) runs them when mvp/server/.env points at
 * a real Postgres, and AUTO-SKIPS in CI / no-DB runs so the suite never breaks
 * without credentials. Verified green against Supabase 2026-05-31.
 *
 * To run: set mvp/server/.env DATABASE_URL (Supabase session pooler) +
 * DEV_BYPASS_AUTH=true, then `npm run test:unit`. The pure household-diff.spec.ts
 * is the no-DB correctness proof and always runs.
 */

const H = { "x-dev-bypass": "true", "content-type": "application/json" };

// A7.3 multi-tenant isolation fixtures.
const SPOOF_ID = "attacker-other-tenant-id";
const TENANT_B_EMAIL = "tenant-b-isolation@firekaro-test.local";
const TENANT_B_MARKER = "TenantB-Only-Member";

const sampleHousehold = {
  healthPremiumAfterJob: 42000,
  healthPremiumRise: 0.1,
  name: "Integration",
  setupMode: "Couple",
  profileComplete: true,
  wizardCompleted: true,
  members: [
    { id: "you", name: "You", dateOfBirth: "1985-01-01", role: "ADULT", city: "Metro", health: "Healthy", riskAppetite: "Moderate", marital: "Married" },
    { id: "spouse", name: "Spouse", dateOfBirth: "1987-01-01", role: "ADULT", city: "Metro", health: "Healthy", riskAppetite: "Moderate", marital: "Married" },
  ],
  businesses: [],
  otherIncome: [],
  investments: [{ id: "inv1", type: "MutualFunds", value: 1000000, ownerId: "you", subtypeData: undefined }],
  liabilities: [{ id: "loan-j", name: "Home", type: "HomeLoan", outstandingBalance: 5000000, monthlyEMI: 45000, interestRate: 8.5, ownerId: "Joint", isSharedWithSpouse: true }],
  insurance: [],
  expenses: {
    avgMonthly: 60000,
    notInvestedMonthly: 12000,
    recurring: [{ id: "r1", label: "EMI", amount: 45000, frequency: "M", source: "auto-loan", sourceRefId: "loan-j" }],
    plannedFuture: [
      {
        id: "abroad",
        label: "Study abroad",
        todayAmount: 9_000_000,
        targetYear: 2040,
        isMultiYear: true,
        foreign: {
          currency: "USD",
          yearlyCost: 50000,
          years: 2,
          exchangeRate: 90,
          markup: 0.02,
          feeRise: 0.04,
          rupeeFall: 0.03,
          asOfYear: 2026,
        },
      },
    ],
  },
};

// Run only when a real DB is configured; auto-skip in CI / no-DB runs.
const RUN_LIVE =
  !!process.env.DATABASE_URL && !/placeholder|PASTE_/.test(process.env.DATABASE_URL);
const dlive = RUN_LIVE ? describe : describe.skip;

/**
 * ADR-0006 migration guard for the assumptions WRITE path.
 *
 * `PUT /api/planner/assumptions` now persists `householdSavingsStepUpPercent`,
 * `householdSplitPercent` and `assumptionsMigratedV` (migration
 * `20260827120000_adr0006_assumptions_columns`). Against a dev DB that has not had
 * `npm run prisma:migrate:deploy` run, the upsert fails on the absent columns — which is a
 * DEPLOY gap, not a code regression. Tests that write assumptions therefore self-skip LOUDLY
 * on such a DB, and assert for real everywhere the migration IS applied.
 */
async function adr0006ColumnsPresent(): Promise<boolean> {
  const cols = await prisma.$queryRaw<{ column_name: string }[]>`
    SELECT column_name FROM information_schema.columns
    WHERE table_name = 'user_assumptions'
      AND column_name IN ('assumptionsMigratedV', 'householdSavingsStepUpPercent', 'householdSplitPercent')`;
  if (cols.length < 3) {
    console.warn(
      "[SKIPPED] assumptions write-path test: migration 20260827120000_adr0006_assumptions_columns " +
        `is NOT applied to this DB (found ${cols.length}/3 columns). Run \`npm run prisma:migrate:deploy\`.`,
    );
    return false;
  }
  return true;
}

dlive("/api/planner integration (live DB — Supabase firekaro-planner)", () => {
  beforeAll(async () => {
    // Clean slate for the dev-bypass user.
    await app.request("/api/planner/all", { method: "DELETE", headers: H });
  });

  it("GET /me returns the dev-bypass user", async () => {
    const res = await app.request("/api/planner/me", { headers: H });
    expect(res.status).toBe(200);
    const body: any = await res.json();
    expect(body.success).toBe(true);
    expect(body.data.email).toBe("dev@firekaro-v6.local");
  });

  it("PUT then GET /household round-trips through the diff engine", async () => {
    const put = await app.request("/api/planner/household", {
      method: "PUT",
      headers: H,
      body: JSON.stringify(sampleHousehold),
    });
    expect(put.status).toBe(200);

    const get = await app.request("/api/planner/household", { headers: H });
    const body: any = await get.json();
    expect(body.data.members).toHaveLength(2);
    expect(body.data.healthPremiumAfterJob).toBe(42000);
    expect(body.data.healthPremiumRise).toBe(0.1);
    expect(body.data.expenses.notInvestedMonthly).toBe(12000);
    expect(body.data.expenses.plannedFuture[0].foreign).toEqual(sampleHousehold.expenses.plannedFuture[0]!.foreign);
    expect(body.data.liabilities[0].ownerId).toBe("Joint");
    expect(body.data.expenses.recurring[0].sourceRefId).toBe("loan-j");
  });

  it("removing the money not invested clears it, rather than keeping the old figure", async () => {
    const { notInvestedMonthly: _gone, ...expenses } = sampleHousehold.expenses;
    await app.request("/api/planner/household", { method: "PUT", headers: H, body: JSON.stringify({ ...sampleHousehold, expenses }) });
    const body: any = await (await app.request("/api/planner/household", { headers: H })).json();
    expect(body.data.expenses.notInvestedMonthly).toBeUndefined();
  });

  it("keeps zero for money not invested, which records the choice to invest it", async () => {
    const expenses = { ...sampleHousehold.expenses, notInvestedMonthly: 0 };
    await app.request("/api/planner/household", { method: "PUT", headers: H, body: JSON.stringify({ ...sampleHousehold, expenses }) });
    const body: any = await (await app.request("/api/planner/household", { headers: H })).json();
    expect(body.data.expenses.notInvestedMonthly).toBe(0);
  });

  it("PUT /household is idempotent (no duplicate rows)", async () => {
    await app.request("/api/planner/household", { method: "PUT", headers: H, body: JSON.stringify(sampleHousehold) });
    await app.request("/api/planner/household", { method: "PUT", headers: H, body: JSON.stringify(sampleHousehold) });
    const get = await app.request("/api/planner/household", { headers: H });
    const body: any = await get.json();
    expect(body.data.members).toHaveLength(2);
    expect(body.data.expenses.recurring).toHaveLength(1); // auto-flow not duplicated
  });

  it("refuses a save from an out-of-date copy, keeps the newer data and the member order", async () => {
    const load = async () => {
      const res = await app.request("/api/planner/household", { headers: H });
      const body: any = await res.json();
      return { revision: res.headers.get("x-revision")!, data: body.data };
    };
    const save = (data: unknown, revision: string) =>
      app.request("/api/planner/household", {
        method: "PUT",
        headers: { ...H, "x-expected-revision": revision },
        body: JSON.stringify(data),
      });
    await app.request("/api/planner/all", { method: "DELETE", headers: H });
    expect((await save(sampleHousehold, "none")).status).toBe(200);
    const deviceA = await load();
    const deviceB = await load();

    const renamed = structuredClone(deviceA.data);
    renamed.members[0].name = "Edited on A";
    expect((await save(renamed, deviceA.revision)).status).toBe(200);

    const stale = structuredClone(deviceB.data);
    stale.investments = [];
    expect((await save(stale, deviceB.revision)).status).toBe(409);
    const after = await load();
    expect(after.data.investments).toHaveLength(1);
    // The first-saved member stays first after being updated.
    expect(after.data.members.map((m: any) => m.id)).toEqual(["you", "spouse"]);

    // Re-sending what is already saved succeeds and does not move the revision.
    expect((await save(after.data, deviceB.revision)).status).toBe(200);
    expect((await load()).revision).toBe(after.revision);
  });

  it("removing a member deletes the orphan row", async () => {
    const oneMember = { ...sampleHousehold, members: [sampleHousehold.members[0]] };
    await app.request("/api/planner/household", { method: "PUT", headers: H, body: JSON.stringify(oneMember) });
    const get = await app.request("/api/planner/household", { headers: H });
    const body: any = await get.json();
    expect(body.data.members).toHaveLength(1);
  });

  it("PUT+GET /assumptions round-trips", async () => {
    if (!(await adr0006ColumnsPresent())) return;
    const assumptions = {
      inflation: 0.06, equityReturn: 0.12, debtReturn: 0.07, realEstateReturn: 0.06, goldReturn: 0.07,
      npsReturn: 0.1, ppfReturn: 0.071, epfReturn: 0.0825, internationalReturn: 0.1, reitReturn: 0.08,
      cryptoReturn: 0, healthcareInflation: 0.14, educationInflation: 0.09, housingInflation: 0.06,
      inflationWeights: { general: 60, healthcare: 20, education: 10, housing: 10 },
      leanMultiplier: 0.6, fatMultiplier: 1.5, withdrawalRule: "Constant",
    };
    await app.request("/api/planner/assumptions", { method: "PUT", headers: H, body: JSON.stringify(assumptions) });
    const get = await app.request("/api/planner/assumptions", { headers: H });
    const body: any = await get.json();
    expect(body.data.equityReturn).toBe(0.12);
    expect(body.data.inflationWeights.general).toBe(60);
  });

  it("rejects an unauthenticated request", async () => {
    const res = await app.request("/api/planner/household"); // no dev-bypass header
    expect(res.status).toBe(401);
  });

  // ===================== A7.3 multi-tenant isolation / IDOR =====================
  // The #1 security property for a multi-tenant finance app holding PAN/salary/family data:
  // userId comes from the session ONLY (hono-route-conventions.md). A tenant leak is catastrophic.

  it("IDOR regression-lock: a spoofed body userId never writes under the spoofed id (write lands on the session user)", async () => {
    // Resolve the REAL session userId so we assert the write landed where it should (not against a
    // known-empty literal — that earlier form was a tautology, caught in independent review 2026-06-07).
    const me: any = await (await app.request("/api/planner/me", { headers: H })).json();
    const meId = me.data.id as string;
    const spoofed = { ...sampleHousehold, userId: SPOOF_ID };
    const put = await app.request("/api/planner/household", { method: "PUT", headers: H, body: JSON.stringify(spoofed) });
    expect(put.status).toBe(200);
    // The write landed under the SESSION user, with the payload's members.
    const mine = await readHousehold(prisma, meId);
    expect(mine, "the write must land under the session user").not.toBeNull();
    expect(mine!.members.length).toBe(sampleHousehold.members.length);
    // The spoofed id received NOTHING — householdSchema strips the body userId today, and if a future
    // edit ever wired body.userId into the repo, this PUT would have created a config under SPOOF_ID
    // and this read would be non-null. This locks the strip/ignore behaviour against regression.
    expect(await readHousehold(prisma, SPOOF_ID), "no household for the spoofed id").toBeNull();
  });

  it("isolation: a real second tenant's household is invisible to the session user, and vice-versa", async () => {
    // A GENUINE cross-tenant test needs a real second user with its OWN data (the prior version queried
    // a never-written id — a tautology). Create tenant B + write a DISTINCT household for them directly.
    await prisma.user.deleteMany({ where: { email: TENANT_B_EMAIL } }); // clean any leftover from a failed run
    const tenantB = await prisma.user.create({ data: { email: TENANT_B_EMAIL, name: "Tenant B" } });
    try {
      // Base on the proven-valid sampleHousehold (same top-level shape) but with a DISTINCT marker
      // member and no owner-ref'd investments/liabilities, so it parses + diffs cleanly for tenant B.
      const householdB = householdSchema.parse({
        ...sampleHousehold,
        name: "TenantB",
        members: [
          { id: "tb-you", name: TENANT_B_MARKER, dateOfBirth: "1980-01-01", role: "ADULT", city: "Metro", health: "Healthy", riskAppetite: "Moderate", marital: "Single" },
        ],
        investments: [],
        liabilities: [],
        expenses: { avgMonthly: 30000, recurring: [], plannedFuture: [] },
      });
      await applyHouseholdPlan(prisma, tenantB.id, diffHousehold(null, householdB));

      // The dev/session user writes their OWN (distinct) household.
      const me: any = await (await app.request("/api/planner/me", { headers: H })).json();
      const meId = me.data.id as string;
      await app.request("/api/planner/household", { method: "PUT", headers: H, body: JSON.stringify(sampleHousehold) });

      // Tenant B's marker member must NEVER appear in the session user's household (read or API)...
      const mineRepo = await readHousehold(prisma, meId);
      expect(mineRepo!.members.some((m) => m.name === TENANT_B_MARKER), "session user must not see tenant B's member").toBe(false);
      const mineApi: any = await (await app.request("/api/planner/household", { headers: H })).json();
      expect(mineApi.data.members.some((m: any) => m.name === TENANT_B_MARKER)).toBe(false);
      // ...and tenant B's own read returns THEIR data, never the session user's members.
      const bRepo = await readHousehold(prisma, tenantB.id);
      expect(bRepo!.members.map((m) => m.name)).toEqual([TENANT_B_MARKER]);
      expect(bRepo!.members.some((m) => sampleHousehold.members.some((s) => s.name === m.name)), "tenant B must not see the session user's members").toBe(false);
    } finally {
      await prisma.user.delete({ where: { id: tenantB.id } }).catch(() => {}); // cascade-deletes tenant B's rows
    }
  });

  it("validation: a malformed household payload is rejected 422 (not 500, not silently accepted)", async () => {
    const res = await app.request("/api/planner/household", {
      method: "PUT",
      headers: H,
      body: JSON.stringify({ members: "not-an-array", setupMode: 123 }),
    });
    expect(res.status).toBe(422);
    const body: any = await res.json();
    expect(body.success).toBe(false);
  });

  it("validation: invalid JSON is rejected 400 (trust-boundary guard)", async () => {
    const res = await app.request("/api/planner/household", {
      method: "PUT",
      headers: H,
      body: "{ not valid json",
    });
    expect(res.status).toBe(400);
  });

  // ===================== A7.4 persistence round-trip integrity =====================
  // The diff engine + repo are the product plan's own "highest-complexity / silent-data-loss" risk.
  // The base round-trip test leaves subtypeData undefined — so the per-type natural-granularity
  // fields (qty/price, principal/rate/bank, gold subtype/grams, RE ownership/role, ESOP grant) are
  // UNTESTED. A dropped field here is a silent data loss the user never sees until it matters.

  it("subtype round-trip: per-type investment fields survive PUT->GET (no silent field drop)", async () => {
    const richInvestments = [
      { id: "stk1", type: "Stocks", value: 50000, ownerId: "you", qty: 100, pricePerShare: 500, bucket: 4, holdingsCount: 3 },
      { id: "fd1", type: "FD", value: 200000, ownerId: "you", principal: 200000, interestRate: 7.1, maturityYear: 2030, bank: "HDFC" },
      { id: "gold1", type: "Gold", value: 100000, ownerId: "Joint", subtype: "SGB", grams: 20, pricePerGram: 5000 },
      { id: "re1", type: "RealEstate", value: 8000000, ownerId: "you", city: "Metro", ownership: "Self", purchaseYear: 2018, realEstateRole: "PrimaryResidence" },
      { id: "esop1", type: "ESOP", value: 300000, ownerId: "you", totalGrantValue: 500000, vestedPercent: 60 },
    ];
    const household = { ...sampleHousehold, investments: richInvestments };
    const put = await app.request("/api/planner/household", { method: "PUT", headers: H, body: JSON.stringify(household) });
    expect(put.status).toBe(200);

    const body: any = await (await app.request("/api/planner/household", { headers: H })).json();
    // Guard against a silently-dropped ROW (not just a field) — independent review 2026-06-07.
    expect(body.data.investments, "all 5 investments must round-trip").toHaveLength(5);
    const byId: Record<string, any> = Object.fromEntries(body.data.investments.map((i: any) => [i.id, i]));

    // `value` is asserted on every type — it is the field every downstream consumer reads, so a
    // silent value corruption must fail here (the omission was flagged in independent review).
    expect(byId.stk1, "Stocks qty/price/bucket/holdingsCount/value round-trip").toMatchObject({
      type: "Stocks", ownerId: "you", value: 50000, qty: 100, pricePerShare: 500, bucket: 4, holdingsCount: 3,
    });
    expect(byId.fd1, "FD principal/rate/maturity/bank/value round-trip").toMatchObject({
      type: "FD", value: 200000, principal: 200000, interestRate: 7.1, maturityYear: 2030, bank: "HDFC",
    });
    expect(byId.gold1, "Gold subtype/grams/pricePerGram + Joint owner + value round-trip").toMatchObject({
      type: "Gold", ownerId: "Joint", value: 100000, subtype: "SGB", grams: 20, pricePerGram: 5000,
    });
    expect(byId.re1, "RealEstate ownership/role/city/purchaseYear/value round-trip").toMatchObject({
      type: "RealEstate", value: 8000000, ownership: "Self", realEstateRole: "PrimaryResidence", city: "Metro", purchaseYear: 2018,
    });
    expect(byId.esop1, "ESOP grant/vested/value round-trip").toMatchObject({
      type: "ESOP", value: 300000, totalGrantValue: 500000, vestedPercent: 60,
    });
  });

  it("expense-history round-trip: the separate snapshot key persists deep-equal", async () => {
    const snapshots = [
      { period: "2025-04", fy: "2025-26", capturedAt: "2025-04-30T00:00:00.000Z", totalAnnual: 720000, byBucket: { Housing: 360000, Food: 180000, Other: 180000 }, fireNumber: 80000000, netWorth: 11000000 },
      { period: "2025-05", fy: "2025-26", capturedAt: "2025-05-31T00:00:00.000Z", totalAnnual: 744000, byBucket: { Housing: 360000, Food: 200000, Other: 184000 }, fireTargetYear: 2050 },
    ];
    const put = await app.request("/api/planner/expense-history", { method: "PUT", headers: H, body: JSON.stringify(snapshots) });
    expect(put.status).toBe(200);
    const body: any = await (await app.request("/api/planner/expense-history", { headers: H })).json();
    expect(body.data, "expense-history snapshots round-trip deep-equal").toEqual(snapshots);
  });

  // ===================== #138 plan-baseline (dedicated entity, ui-prefs blob) =====================

  // A COMPLETE Assumptions object (what the frontend's a.values actually sends) — including the
  // two fields assumptionsSchema defaults (householdSplitPercent, householdSavingsStepUpPercent),
  // so the round-trip is exact and the assumptions copy is provably preserved verbatim.
  const sampleAssumptions = {
    inflation: 0.06, equityReturn: 0.12, debtReturn: 0.07, realEstateReturn: 0.06, goldReturn: 0.07,
    npsReturn: 0.1, ppfReturn: 0.071, epfReturn: 0.0825, internationalReturn: 0.1, reitReturn: 0.08,
    cryptoReturn: 0, healthcareInflation: 0.14, educationInflation: 0.09, housingInflation: 0.06,
    inflationWeights: { general: 60, healthcare: 20, education: 10, housing: 10 },
    leanMultiplier: 0.6, fatMultiplier: 1.5, withdrawalRule: "Constant",
    householdSplitPercent: 50, householdSavingsStepUpPercent: 0,
    salaryGrowthRealPercent: 2, salaryGrowthTaperAge: 50, expenseGrowthAboveInflationPercent: 0,
  };
  const sampleBaseline = {
    capturedAt: "2026-06-10T00:00:00.000Z",
    fireNumber: 105500000, fireAge: 56, yearsToFire: 25.58, netWorth: 11000000,
    monthlyContribution: 160000, annualExpenses: 2076000,
    assumptions: sampleAssumptions,
  };

  it("PUT+GET /plan-baseline round-trips the full shape INCLUDING the assumptions copy", async () => {
    const put = await app.request("/api/planner/plan-baseline", { method: "PUT", headers: H, body: JSON.stringify(sampleBaseline) });
    expect(put.status).toBe(200);
    const body: any = await (await app.request("/api/planner/plan-baseline", { headers: H })).json();
    expect(body.success).toBe(true);
    expect(body.data, "plan-baseline round-trips deep-equal incl. assumptions copy").toEqual(sampleBaseline);
    // The assumptions copy is the load-bearing field for honest decomposition — assert it explicitly.
    expect(body.data.assumptions.swrOverride === undefined || body.data.assumptions.swrOverride === null).toBe(true);
    expect(body.data.assumptions.equityReturn).toBe(0.12);
  });

  it("plan-baseline and ui prefs CO-RESIDE in the blob without clobbering each other", async () => {
    // Write a ui pref, then the baseline, then a second ui pref — the baseline must survive, and
    // the ui fields must survive a baseline write (the merge-safe read-modify-write contract).
    await app.request("/api/planner/ui", { method: "PUT", headers: H, body: JSON.stringify({ isFamilyView: true, currentFY: "2025-26" }) });
    await app.request("/api/planner/plan-baseline", { method: "PUT", headers: H, body: JSON.stringify(sampleBaseline) });
    await app.request("/api/planner/ui", { method: "PUT", headers: H, body: JSON.stringify({ isFamilyView: false, currentFY: "2025-26" }) });

    const ui: any = await (await app.request("/api/planner/ui", { headers: H })).json();
    const baseline: any = await (await app.request("/api/planner/plan-baseline", { headers: H })).json();
    expect(ui.data.isFamilyView, "later ui write took effect").toBe(false);
    expect(baseline.data, "the baseline survived the two ui writes").not.toBeNull();
    expect(baseline.data.fireNumber).toBe(105500000);
  });

  // ---- T-377 (QN-2): the `quick` carve-out on uiBodySchema ----
  it("PUT /ui with `quick` round-trips it (without the schema entry it would be silently stripped)", async () => {
    const quick = {
      guess: 100_000_000,
      completedAt: "2026-08-27T00:00:00.000Z",
      createdIds: ["inv-1", "mem-2"],
      directPlans: true,
    };
    const put = await app.request("/api/planner/ui", {
      method: "PUT",
      headers: H,
      body: JSON.stringify({ isFamilyView: false, currentFY: "2025-26", quick }),
    });
    expect(put.status).toBe(200);

    const got: any = await (await app.request("/api/planner/ui", { headers: H })).json();
    expect(got.data.quick, "quick survived the strip-mode parse + the merge").toEqual(quick);
  });

  it("PUT /ui WITHOUT `quick` leaves an existing `quick` intact (merge, not replace)", async () => {
    const quick = { guess: 50_000_000, directPlans: false };
    await app.request("/api/planner/ui", {
      method: "PUT",
      headers: H,
      body: JSON.stringify({ isFamilyView: false, currentFY: "2025-26", quick }),
    });
    // A plain ui write from a client that knows nothing about `quick` (e.g. a family-view toggle).
    await app.request("/api/planner/ui", {
      method: "PUT",
      headers: H,
      body: JSON.stringify({ isFamilyView: true, currentFY: "2025-26" }),
    });

    const got: any = await (await app.request("/api/planner/ui", { headers: H })).json();
    expect(got.data.isFamilyView, "the later ui write took effect").toBe(true);
    expect(got.data.quick, "the quick blob was NOT clobbered by a quick-less write").toEqual(quick);
  });

  it("PUT /ui rejects a malformed `quick` (422) — a negative guess is not a number we accept", async () => {
    const res = await app.request("/api/planner/ui", {
      method: "PUT",
      headers: H,
      body: JSON.stringify({ isFamilyView: false, quick: { guess: -1 } }),
    });
    expect(res.status).toBe(422);
  });

  it("GET /plan-baseline rejects an unauthenticated request (401)", async () => {
    const res = await app.request("/api/planner/plan-baseline"); // no dev-bypass header
    expect(res.status).toBe(401);
  });

  it("PUT /plan-baseline rejects a malformed payload 422 (missing the assumptions copy)", async () => {
    const res = await app.request("/api/planner/plan-baseline", {
      method: "PUT", headers: H,
      body: JSON.stringify({ capturedAt: "2026-06-10T00:00:00.000Z", fireNumber: 1, fireAge: 50, yearsToFire: 10, netWorth: 1, monthlyContribution: 1, annualExpenses: 1 }),
    });
    expect(res.status).toBe(422);
  });

  // ===================== ADR-0006 frameVersion round-trip (T-379-fix) =====================
  // Regression lock for the HIGH bug the server-schema-parity spec catches at the no-DB layer
  // (src/lib/server-schema-parity.spec.ts): `frameVersion` was declared on the frontend
  // PlanBaseline/LifecycleSnapshot types and persisted client-side, but the server's strip-mode
  // Zod schemas never declared it — every ServerAdapter round-trip silently lost it. This proves
  // the fix end-to-end through the real Hono route -> Prisma -> Supabase path.

  it("PUT+GET /plan-baseline round-trips frameVersion (ADR-0006)", async () => {
    const baselineWithFrame = { ...sampleBaseline, frameVersion: "adr-0006" };
    const put = await app.request("/api/planner/plan-baseline", {
      method: "PUT", headers: H, body: JSON.stringify(baselineWithFrame),
    });
    expect(put.status).toBe(200);

    const body: any = await (await app.request("/api/planner/plan-baseline", { headers: H })).json();
    expect(body.data.frameVersion, "frameVersion survived the plan-baseline round-trip").toBe("adr-0006");
  });

  it("PUT+GET /ui round-trips lifecycleSnapshot.frameVersion AND quick.directPlans together", async () => {
    const lifecycleSnapshot = {
      capturedAt: "2026-08-27T00:00:00.000Z",
      fireAge: 52.4,
      fireYear: 2044,
      currentCorpus: 6200000,
      fireNumber: 34285714,
      savingsRatePct: 42,
      milestoneBand: 25,
      activeNudgeIds: ["milestone-25"],
      monteCarloP50Age: 53,
      frameVersion: "adr-0006",
    };
    const quick = { directPlans: true };
    const put = await app.request("/api/planner/ui", {
      method: "PUT",
      headers: H,
      body: JSON.stringify({ isFamilyView: false, currentFY: "2025-26", lifecycleSnapshot, quick }),
    });
    expect(put.status).toBe(200);

    const got: any = await (await app.request("/api/planner/ui", { headers: H })).json();
    expect(got.data.lifecycleSnapshot?.frameVersion, "lifecycleSnapshot.frameVersion survived").toBe("adr-0006");
    expect(got.data.quick?.directPlans, "quick.directPlans survived alongside lifecycleSnapshot").toBe(true);
  });

  // ADR-0006: `assumptionsMigratedV`, `householdSavingsStepUpPercent` and `householdSplitPercent`
  // are declared on `assumptionsSchema` (so PUT validated and 200-accepted them) but used to have
  // NO Prisma column on `UserAssumptions` — the upsert silently discarded them and GET always
  // returned the research default. A DIFFERENT bug class from the `frameVersion` gap above:
  // frameVersion was dropped by a strip-mode Zod schema that never declared the field; these three
  // were dropped one layer deeper, at the Prisma WRITE. Fixed by migration
  // `20260827120000_adr0006_assumptions_columns` + `buildAssumptionsWriteData`/`mapAssumptionsRow`.
  //
  // Double-gated: on a live DB (the dlive gate) AND on the columns existing, so a checkout whose
  // dev DB has not yet had `prisma migrate deploy` run stays green instead of failing on absent
  // columns — while still PROVING the fix everywhere the migration is applied. The skip is LOUD.
  it("PUT+GET /assumptions persists assumptionsMigratedV + householdSavingsStepUpPercent + householdSplitPercent", async () => {
    if (!(await adr0006ColumnsPresent())) return;

    const assumptionsWithStamp = {
      ...sampleAssumptions,
      householdSavingsStepUpPercent: 0, // a DELIBERATE user choice — must not be lifted to the default
      householdSplitPercent: 40,
      assumptionsMigratedV: 1,
    };
    const put = await app.request("/api/planner/assumptions", {
      method: "PUT", headers: H, body: JSON.stringify(assumptionsWithStamp),
    });
    expect(put.status).toBe(200);

    const got: any = await (await app.request("/api/planner/assumptions", { headers: H })).json();
    expect(got.data.assumptionsMigratedV, "the ADR-0006 migration stamp persists").toBe(1);
    expect(
      got.data.householdSavingsStepUpPercent,
      "a deliberate 0 step-up survives the round-trip (not overwritten by the research default 2)",
    ).toBe(0);
    expect(got.data.householdSplitPercent, "a non-default split % persists").toBe(40);
  });
});
