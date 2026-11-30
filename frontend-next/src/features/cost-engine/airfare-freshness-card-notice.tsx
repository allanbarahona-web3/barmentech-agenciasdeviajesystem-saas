"use client";

import type { AirfareFreshnessCardState } from "./use-airfare-freshness-cards";

export function AirfareFreshnessCardNotice({
  state,
  onUpdate,
  onRetry,
}: {
  state: AirfareFreshnessCardState;
  onUpdate: () => void;
  onRetry: () => void;
}) {
  if (state === "fresh") return null;
  if (state === "checking") {
    return <p style={{ margin: "12px 0 0", color: "#6b7280", fontSize: 13 }}>Verificando actualización de tarifas aéreas…</p>;
  }
  if (state === "error") {
    return (
      <div style={{ marginTop: 12, borderRadius: 8, background: "#fef2f2", padding: 10 }}>
        <p style={{ margin: 0, color: "#991b1b", fontSize: 13 }}>No se pudo verificar la actualización de tarifas aéreas.</p>
        <button type="button" onClick={(event) => { event.stopPropagation(); onRetry(); }} style={buttonStyle}>Reintentar</button>
      </div>
    );
  }
  return (
    <div style={{ marginTop: 12, borderRadius: 8, background: "#fffbeb", padding: 10 }}>
      <p style={{ margin: 0, color: "#92400e", fontWeight: 700, fontSize: 13 }}>Airfare pendiente de actualización</p>
      <p style={{ margin: "4px 0 0", color: "#92400e", fontSize: 13 }}>Actualiza las tarifas aéreas de este viaje para continuar con contratos.</p>
      <button type="button" onClick={(event) => { event.stopPropagation(); onUpdate(); }} style={buttonStyle}>Actualizar Airfare</button>
    </div>
  );
}

const buttonStyle = {
  marginTop: 8,
  border: 0,
  borderRadius: 6,
  padding: "6px 10px",
  background: "#b45309",
  color: "white",
  cursor: "pointer",
  fontSize: 13,
  fontWeight: 600,
} as const;
