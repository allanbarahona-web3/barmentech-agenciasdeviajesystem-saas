import type { AttendanceState } from '@/lib/attendance-api';

export const ATTENDANCE_STATE_OPTIONS: readonly AttendanceState[] = [
  'WORKING',
  'SOCIAL_MEDIA',
  'PERSONAL_TIME',
  'MEETING',
  'BREAK1',
  'LUNCH',
  'BREAK2',
  'BREAK3',
  'OT',
  'OFF',
];

export const ATTENDANCE_STATE_LABELS: Record<AttendanceState, string> = {
  WORKING: 'Trabajando',
  SOCIAL_MEDIA: 'Redes',
  PERSONAL_TIME: 'Tiempo personal',
  MEETING: 'Reunión',
  BREAK1: 'Descanso 1',
  LUNCH: 'Almuerzo',
  BREAK2: 'Descanso 2',
  BREAK3: 'Descanso 3',
  OT: 'Horas extra',
  OFF: 'Fuera de jornada',
};

export function formatAttendanceState(state: string): string {
  return ATTENDANCE_STATE_LABELS[state as AttendanceState] ?? state;
}
