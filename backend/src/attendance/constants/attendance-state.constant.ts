export const ATTENDANCE_STATES = [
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
] as const;

export type AttendanceState = (typeof ATTENDANCE_STATES)[number];
