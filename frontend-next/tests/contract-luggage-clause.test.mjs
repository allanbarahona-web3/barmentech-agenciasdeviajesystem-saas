import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
  formatContractLuggageClause,
  selectedContractLuggageOptions,
  updateContractLuggageClause,
} from "../src/features/contracts-form/luggage-clause.ts";

const read = (path) => readFileSync(new URL(`../src/${path}`, import.meta.url), "utf8");
const travelStep = read("features/contracts-form/wizard/steps/travel/TravelStep.tsx");
const wizard = read("features/contracts-form/wizard/ContractsWizard.tsx");
const document = read("features/documents/contract/contract-document.ts");

test("existing draft baggage labels reopen as their standardized selector selections", () => {
  assert.deepEqual(
    [...selectedContractLuggageOptions("Equipaje de Mano + Carry On")],
    ["Equipaje personal", "Carry-On"],
  );
  assert.equal(
    updateContractLuggageClause("Equipaje de Mano + Carry On", "Equipaje documentado", true),
    "Equipaje personal + Carry-On + Equipaje documentado",
  );
});

test("preview and new contract output standardize only known baggage labels", () => {
  assert.equal(
    formatContractLuggageClause("Equipaje de Mano + Carry On + Equipaje Documentado"),
    "Equipaje personal + Carry-On + Equipaje documentado",
  );
  assert.equal(
    formatContractLuggageClause("Equipaje de Mano + Maleta con 10 kg"),
    "Equipaje personal + Maleta con 10 kg",
  );
  assert.match(document, /formatContractLuggageClause\(state\.luggageClause\)/);
});

test("draft persistence keeps the stored clause while the selector uses canonical options", () => {
  assert.match(travelStep, /CONTRACT_LUGGAGE_OPTIONS\.map/);
  assert.match(travelStep, /selectedContractLuggageOptions\(state\.luggageClause\)/);
  assert.match(travelStep, /updateContractLuggageClause\(prev\.luggageClause, option, checked\)/);
  assert.match(wizard, /payloadJson: JSON\.stringify\(state\)/);
  assert.match(wizard, /\.\.\.payloadState/);
});
