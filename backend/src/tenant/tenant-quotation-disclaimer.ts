import { BadRequestException } from "@nestjs/common";

export const DEFAULT_TENANT_QUOTATION_DISCLAIMER =
  "Todo sujeto a disponibilidad.";
export const TENANT_QUOTATION_DISCLAIMER_MAX_LENGTH = 2000;

/**
 * Resolves the text rendered in a quotation without requiring configuration
 * reads to create or backfill tenant records.
 */
export function resolveTenantQuotationDisclaimer(
  value: string | null | undefined,
): string {
  return value?.trim() || DEFAULT_TENANT_QUOTATION_DISCLAIMER;
}

/** Keeps PATCH semantics distinct: null or blank restores the default. */
export function normalizeTenantQuotationDisclaimer(value: unknown): string | null {
  if (value === null) return null;
  if (typeof value !== "string") {
    throw new BadRequestException("TENANT_QUOTATION_DISCLAIMER_INVALID");
  }

  const normalized = value.trim();
  if (normalized.length > TENANT_QUOTATION_DISCLAIMER_MAX_LENGTH) {
    throw new BadRequestException("TENANT_QUOTATION_DISCLAIMER_TOO_LONG");
  }
  return normalized || null;
}
