-- Free-tool clicks on the sign-in screen. ADDITIVE ONLY: one enum value; no existing row changes.
-- AUTHORED, NOT APPLIED — run `npm run prisma:migrate:deploy` before restarting the API.
ALTER TYPE "ActivationEventType" ADD VALUE 'signin_tool_clicked';
