-- Visits and completed calculations per public page. ADDITIVE ONLY: two enum values and one
-- nullable column; no existing row changes. AUTHORED, NOT APPLIED — run
-- `npm run prisma:migrate:deploy` before restarting the API.
ALTER TYPE "ActivationEventType" ADD VALUE 'page_viewed';
ALTER TYPE "ActivationEventType" ADD VALUE 'calculation_completed';
ALTER TABLE "activation_event" ADD COLUMN "page" TEXT;
