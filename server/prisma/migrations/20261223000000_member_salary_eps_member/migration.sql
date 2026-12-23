-- Has the member's EPF passbook shown EPS contributions since before 17 Sep 2026? Nullable/additive,
-- NULL = not answered. AUTHORED, NOT APPLIED: the deploy window applies it with
-- `npm run prisma:migrate:deploy`.
ALTER TABLE "members" ADD COLUMN "salaryEpsMember" BOOLEAN;
