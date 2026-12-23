-- What the member's EPF passbook shows for EPS: "before2026" | "from2026" | "never". Nullable and
-- additive, NULL = not answered. AUTHORED, NOT APPLIED: run `npm run prisma:migrate:deploy` in the
-- deploy window, BEFORE the server restarts on the new client.
ALTER TABLE "members" ADD COLUMN "salaryEpsMembership" TEXT;
