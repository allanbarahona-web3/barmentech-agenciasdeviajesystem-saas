-- Nullable storage preserves existing tenants without a backfill. Reads resolve
-- NULL to the application default; an explicit blank PATCH restores this state.
ALTER TABLE "tenants"
ADD COLUMN "quotationDisclaimer" VARCHAR(2000);
