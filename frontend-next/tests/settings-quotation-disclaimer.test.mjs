import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const source = (path) => readFileSync(new URL(`../src/${path}`, import.meta.url), "utf8");
const settings = source("app/settings/page.tsx");
const authApi = source("lib/auth-api.ts");

test("Settings loads and displays the tenant quotation disclaimer", () => {
  assert.match(authApi, /quotationDisclaimer: string/);
  assert.match(settings, /setQuotationDisclaimer\(data\.quotationDisclaimer \|\| ""\)/);
  assert.match(settings, /Leyenda de cotización/);
  assert.match(settings, /Se incluirá en las nuevas propuestas\. Si lo dejás vacío,/);
  assert.match(settings, /maxLength=\{QUOTATION_DISCLAIMER_MAX_LENGTH\}/);
});

test("Settings sends a changed multiline quotation disclaimer and accepts the authoritative response", () => {
  assert.match(authApi, /quotationDisclaimer\?: string \| null/);
  assert.match(settings, /const quotationDisclaimerChanged = quotationDisclaimer !== savedQuotationDisclaimer/);
  assert.match(settings, /\.\.\.\(quotationDisclaimerChanged \? \{ quotationDisclaimer \} : \{\}\)/);
  assert.match(settings, /const resolvedQuotationDisclaimer = updatedConfig\.quotationDisclaimer/);
  assert.match(settings, /setQuotationDisclaimer\(resolvedQuotationDisclaimer\)/);
  assert.match(settings, /setSavedQuotationDisclaimer\(resolvedQuotationDisclaimer\)/);
});

test("Settings omits unchanged text, sends blanks for reset, and preserves input on save failure", () => {
  const save = settings.slice(settings.indexOf("const quotationDisclaimerChanged"), settings.indexOf("// Mensaje específico si se cambiaron emails"));
  const failure = settings.slice(
    settings.indexOf("} catch (err) {", settings.indexOf("const handleSaveConfig")),
    settings.indexOf("};", settings.indexOf("const handleSaveConfig")),
  );

  assert.match(save, /quotationDisclaimerChanged \? \{ quotationDisclaimer \} : \{\}/);
  assert.doesNotMatch(save, /quotationDisclaimer \? \{ quotationDisclaimer \}/);
  assert.doesNotMatch(failure, /setQuotationDisclaimer\(/);
});

test("Settings remains ADMIN-only", () => {
  assert.match(settings, /session\.user\.role !== "ADMIN"/);
});
