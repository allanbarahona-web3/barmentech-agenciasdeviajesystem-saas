import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import {
  ATTENDANCE_STATE_LABELS,
  ATTENDANCE_STATE_OPTIONS,
  formatAttendanceState,
} from '../src/lib/attendance-labels.ts';

const readSource = (path) => readFileSync(new URL(path, import.meta.url), 'utf8');

test('attendance activity options keep their API codes and Spanish labels', () => {
  assert.ok(ATTENDANCE_STATE_OPTIONS.includes('SOCIAL_MEDIA'));
  assert.ok(ATTENDANCE_STATE_OPTIONS.includes('PERSONAL_TIME'));
  assert.equal(ATTENDANCE_STATE_LABELS.SOCIAL_MEDIA, 'Redes');
  assert.equal(ATTENDANCE_STATE_LABELS.PERSONAL_TIME, 'Tiempo personal');
  assert.equal(formatAttendanceState('WORKING'), 'Trabajando');
  assert.equal(formatAttendanceState('MEETING'), 'Reunión');
  assert.equal(formatAttendanceState('BREAK1'), 'Descanso 1');
  assert.equal(formatAttendanceState('BREAK2'), 'Descanso 2');
  assert.equal(formatAttendanceState('BREAK3'), 'Descanso 3');
  assert.equal(formatAttendanceState('LUNCH'), 'Almuerzo');
  assert.equal(formatAttendanceState('OT'), 'Horas extra');
  assert.equal(formatAttendanceState('OFF'), 'Fuera de jornada');
});

test('the selector displays labels while submitting the unchanged attendance code', () => {
  const widget = readSource('../src/components/attendance-widget.tsx');
  const api = readSource('../src/lib/attendance-api.ts');

  assert.match(widget, /ATTENDANCE_STATE_OPTIONS\.map\(\(state\)/);
  assert.match(widget, /<option key=\{state\} value=\{state\}>/);
  assert.match(widget, /\{ATTENDANCE_STATE_LABELS\[state\]\}/);
  assert.match(widget, /if \(state === "SOCIAL_MEDIA"\) return "is-working"/);
  assert.match(widget, /if \(state === "PERSONAL_TIME"\) return "is-working"/);
  assert.match(api, /body: JSON\.stringify\(\{ state \}\)/);
});

test('attendance displays and correction options use the shared state mapping', () => {
  const timesheet = readSource('../src/app/my-timesheet/page.tsx');
  const adminAttendance = readSource('../src/app/admin/attendance/page.tsx');
  const correctionEditor = readSource('../src/components/correction-edit-modal.tsx');
  const adminHistory = readSource('../src/components/admin-attendance-corrections-dialog.tsx');
  const employeeHistory = readSource('../src/components/corrections-modal.tsx');

  assert.match(timesheet, /formatAttendanceState\(entry\.type\)/);
  assert.match(adminAttendance, /formatAttendanceState\(state\)/);
  assert.match(adminAttendance, /id="attendance-filter-state"/);
  assert.match(adminAttendance, /type: filters\.type \|\| undefined/);
  assert.match(correctionEditor, /ATTENDANCE_STATE_OPTIONS\.map\(\(state\).*value=\{state\}/);
  assert.match(correctionEditor, /formatAttendanceState\(state\)/);
  assert.match(adminHistory, /formatAttendanceState\(correction\.beforeType\)/);
  assert.match(employeeHistory, /formatAttendanceState\(correction\.afterType\)/);
});
