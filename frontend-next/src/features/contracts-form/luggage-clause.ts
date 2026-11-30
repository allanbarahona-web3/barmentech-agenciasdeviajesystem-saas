export const CONTRACT_LUGGAGE_OPTIONS = [
  "Equipaje personal",
  "Carry-On",
  "Equipaje documentado",
] as const;

export type ContractLuggageOption = (typeof CONTRACT_LUGGAGE_OPTIONS)[number];

const LEGACY_LUGGAGE_LABELS: Readonly<Record<string, ContractLuggageOption>> = {
  "Equipaje de Mano": "Equipaje personal",
  "Carry On": "Carry-On",
  "Equipaje Documentado": "Equipaje documentado",
};

const CANONICAL_LUGGAGE_OPTIONS = new Set<string>(CONTRACT_LUGGAGE_OPTIONS);

function canonicalLuggageOption(value: string): ContractLuggageOption | null {
  const trimmed = value.trim();
  if (CANONICAL_LUGGAGE_OPTIONS.has(trimmed)) return trimmed as ContractLuggageOption;
  return LEGACY_LUGGAGE_LABELS[trimmed] ?? null;
}

function clauseParts(value: string): string[] {
  return String(value ?? "").split(" + ");
}

/** Resolves legacy baggage labels for selector state without changing a saved clause. */
export function selectedContractLuggageOptions(value: string): Set<ContractLuggageOption> {
  const selected = new Set<ContractLuggageOption>();
  for (const part of clauseParts(value)) {
    const option = canonicalLuggageOption(part);
    if (option) selected.add(option);
  }
  return selected;
}

/** Formats only known baggage-label tokens; custom clause text remains verbatim. */
export function formatContractLuggageClause(value: string): string {
  return clauseParts(value)
    .map((part) => canonicalLuggageOption(part) ?? part)
    .join(" + ");
}

/** Updates selector-owned labels while retaining any custom clause tokens unchanged. */
export function updateContractLuggageClause(
  value: string,
  option: ContractLuggageOption,
  checked: boolean,
): string {
  const selected = selectedContractLuggageOptions(value);
  const customParts = clauseParts(value).filter(
    (part) => part.trim() && !canonicalLuggageOption(part),
  );

  if (checked) selected.add(option);
  else selected.delete(option);

  return [
    ...CONTRACT_LUGGAGE_OPTIONS.filter((candidate) => selected.has(candidate)),
    ...customParts,
  ].join(" + ");
}
