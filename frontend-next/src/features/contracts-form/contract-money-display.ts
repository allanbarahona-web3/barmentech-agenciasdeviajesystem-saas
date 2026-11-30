import { formatFinanceMoneyDisplay } from "@/lib/finance-money-display";

/** Formats a Contract amount for display without changing its Decimal-string authority. */
export function formatPublishedContractAmount(value: string | null | undefined, currency: string): string {
  const amount = String(value ?? "").trim();
  if (!amount) return "";
  return formatFinanceMoneyDisplay(amount, currency, { locale: "es-CR" });
}
