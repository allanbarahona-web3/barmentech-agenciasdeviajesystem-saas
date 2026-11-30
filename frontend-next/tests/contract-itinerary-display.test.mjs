import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { contractItineraryForDisplay } from "../src/features/contracts-form/itinerary-display.ts";

const document = readFileSync(
  new URL("../src/features/documents/contract/contract-document.ts", import.meta.url),
  "utf8",
);
const builder = readFileSync(
  new URL("../src/features/documents/builder/document-builder.ts", import.meta.url),
  "utf8",
);
const wizard = readFileSync(
  new URL("../src/features/contracts-form/wizard/ContractsWizard.tsx", import.meta.url),
  "utf8",
);

test("itinerary display sorts calendar dates chronologically and keeps same-day sequence", () => {
  const itinerary = [
    { id: "return", date: "2026-12-02", detail: "Regreso" },
    { id: "arrival", date: "2026-11-30", detail: "Llegada" },
    { id: "transfer", date: "2026-11-30", detail: "Traslado" },
  ];

  const displayed = contractItineraryForDisplay(itinerary);

  assert.deepEqual(displayed.map((item) => item.detail), ["Llegada", "Traslado", "Regreso"]);
  assert.deepEqual(itinerary.map((item) => item.detail), ["Regreso", "Llegada", "Traslado"]);
});

test("undated entries remain in their original slots", () => {
  const itinerary = [
    { id: "note", date: "", detail: "Pendiente" },
    { id: "return", date: "2026-12-02", detail: "Regreso" },
    { id: "arrival", date: "2026-11-30", detail: "Llegada" },
  ];

  assert.deepEqual(
    contractItineraryForDisplay(itinerary).map((item) => item.detail),
    ["Pendiente", "Llegada", "Regreso"],
  );
});

test("preview and archive use the shared contract document renderer", () => {
  assert.match(document, /contractItineraryForDisplay\(state\.itinerary\)/);
  assert.match(builder, /buildContractPdfHtml\(\s*state,/);
  assert.equal(
    [...wizard.matchAll(/const documentPackage = buildDocumentPackage\(state,/g)].length,
    2,
  );
});
