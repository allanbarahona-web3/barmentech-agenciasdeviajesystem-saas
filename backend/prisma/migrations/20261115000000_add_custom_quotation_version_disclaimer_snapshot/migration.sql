-- Nullable for existing immutable versions: NULL preserves their historical
-- output and intentionally does not backfill or rewrite generated documents.
ALTER TABLE "custom_quotation_versions"
ADD COLUMN "quotationDisclaimer" VARCHAR(2000);
