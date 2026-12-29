-- F9: goals priced in another currency
ALTER TABLE "planned_future_lines" ADD COLUMN "foreign" JSONB;
