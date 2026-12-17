// Reschedule policy: one source for the facts quoted by reschedule_session's
// description, error messages, checks and monthly allowance key.
//
// The authoritative product policy is FAQ F017 (12 hours' notice, 3 reschedules
// per student per month; the newest entry superseding F002) and FAQ F016 (no
// sessions 30 December - 3 January). data/faqs.json stays the user-facing
// knowledge base; this module mirrors it for code so prose, checks and messages
// cannot drift apart.

import { dateInTimeZone } from './normalize.js';

const MINUTE_MS = 60 * 1000;

export const RESCHEDULE_POLICY = Object.freeze({
  noticeHours: 12,
  maxReschedulesPerMonth: 3,
  defaultDurationMinutes: 45,
  winterBreak: Object.freeze({
    label: '30 December to 3 January',
    monthDays: Object.freeze(['12-30', '12-31', '01-01', '01-02', '01-03']),
  }),
});

export const NOTICE_MS = RESCHEDULE_POLICY.noticeHours * 60 * MINUTE_MS;

/** Length of a session in ms, falling back to the policy default. */
export function sessionDurationMs(session) {
  const minutes =
    Number.isFinite(session.duration_min) && session.duration_min > 0
      ? session.duration_min
      : RESCHEDULE_POLICY.defaultDurationMinutes;
  return minutes * MINUTE_MS;
}

/** Half-open intervals [start, end): sessions that merely touch endpoints do not overlap. */
export function overlaps(aStart, aEnd, bStart, bEnd) {
  return aStart < bEnd && bStart < aEnd;
}

/** Calendar month (YYYY-MM) of an instant in the programme timezone. */
export function monthKeyOf(ms, timeZone) {
  return dateInTimeZone(ms, timeZone).slice(0, 7);
}

/** Local date (YYYY-MM-DD) when an instant falls in the winter break, else null. */
export function winterBreakDate(ms, timeZone) {
  const localDate = dateInTimeZone(ms, timeZone);
  const monthDay = localDate.slice(5);
  return RESCHEDULE_POLICY.winterBreak.monthDays.includes(monthDay) ? localDate : null;
}
