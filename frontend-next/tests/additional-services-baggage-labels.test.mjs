import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8');
const labels = read('../src/shared/additional-services/commercial-service-labels.ts');
const baggageForm = read('../src/app/additional-services/catalog/baggage/page.tsx');
const summary = read('../src/shared/additional-services/service-summary.ts');
const commercialFormatter = read('../src/shared/additional-services/commercial-service-formatter-v1.ts');

test('baggage codes use the established ERP labels in selectors and read-only summaries', () => {
  assert.match(labels, /CARRY_ON: 'Carry-On'/);
  assert.match(labels, /HAND_BAGGAGE: 'Equipaje personal'/);
  assert.match(labels, /CHECKED_BAGGAGE: 'Equipaje documentado'/);
  assert.match(baggageForm, /import \{ BAGGAGE_NAMES \} from '@\/shared\/additional-services\/commercial-service-labels';/);
  assert.match(baggageForm, /\{BAGGAGE_NAMES\[option\]\}/);
  assert.match(summary, /\.map\(\(type\) => BAGGAGE_NAMES\[type\]\)/);
  assert.match(commercialFormatter, /labelFromMap\(BAGGAGE_NAMES, value\)/);
});

test('editing two baggage types reopens the original codes and submits those same codes', () => {
  assert.match(baggageForm, /\(\) => editingLine\?\.baggageTypes \?\? \[\]/);
  assert.match(baggageForm, /checked=\{baggageTypes\.includes\(option\)\}/);
  assert.equal((baggageForm.match(/baggageTypes: \[\.\.\.baggageTypes\]/g) ?? []).length, 2);
});
