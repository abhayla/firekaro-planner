-- F10: health premium after the job ends
ALTER TABLE "household_config" ADD COLUMN "healthPremiumAfterJob" DOUBLE PRECISION;
ALTER TABLE "household_config" ADD COLUMN "healthPremiumRise" DOUBLE PRECISION;
