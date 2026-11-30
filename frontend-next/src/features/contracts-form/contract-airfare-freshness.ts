import type { AirfareTravelFreshness, AirfareTravelSource } from "@/lib/cost-engine-api";

export type ContractAirfareFreshnessResult = "fresh" | "stale";

export async function evaluateContractAirfareFreshness(
  source: AirfareTravelSource,
  readFreshness: (source: AirfareTravelSource) => Promise<AirfareTravelFreshness>,
  refreshAuthoritativePrice?: () => Promise<void>,
): Promise<ContractAirfareFreshnessResult> {
  const freshness = await readFreshness(source);
  if (!freshness.isFresh) return "stale";
  if (refreshAuthoritativePrice) await refreshAuthoritativePrice();
  return "fresh";
}

export function isContractAirfareFreshnessRequired(error: unknown): boolean {
  return Boolean(
    error
    && typeof error === "object"
    && (error as { code?: unknown }).code === "CONTRACT_AIRFARE_DAILY_FRESHNESS_REQUIRED",
  );
}
