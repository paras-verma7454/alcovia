// reschedule_session: move a scheduled session to a new time. It is an action
// tool, so each success is appended to the action log and refusals are not.

import {
  findSession,
  updateSession,
  appendAction,
  getNowIso,
  getMonthlyRescheduleCount,
  recordReschedule,
} from '../store.js';
import { assertSessionAccess } from '../identity.js';
import { normId, parseInstant, dateInTimeZone } from '../normalize.js';
import { invalid, notFound, clarify } from '../errors.js';
import { projectSession } from '../project.js';

// Current reschedule policy (FAQ F017, the newest entry superseding F002):
// at least 12 hours' notice, and at most 3 reschedules per student per month.
// FAQ F016: no sessions from 30 December to 3 January, inclusive.
const MINUTE_MS = 60 * 1000;
const HOUR_MS = 60 * MINUTE_MS;
const NOTICE_MS = 12 * HOUR_MS;
const DEFAULT_DURATION_MIN = 45;
const MAX_RESCHEDULES_PER_MONTH = 3;
const WINTER_BLACKOUT_MM_DD = new Set(['12-30', '12-31', '01-01', '01-02', '01-03']);

const durationMs = (session) =>
  (Number.isFinite(session.duration_min) && session.duration_min > 0
    ? session.duration_min
    : DEFAULT_DURATION_MIN) * MINUTE_MS;

// Half-open intervals [start, end): sessions that merely touch endpoints do not overlap.
const overlaps = (aStart, aEnd, bStart, bEnd) => aStart < bEnd && bStart < aEnd;

export default {
  name: 'reschedule_session',
  description:
    'Move one scheduled session to a new date and time. Only sessions of students the authenticated caller may act for can be moved (a teen\'s own, a parent\'s children, a coach\'s assigned students). Current policy (FAQ F017): at least 12 hours\' notice before the session\'s current start and before new_datetime, and at most 3 successful reschedules per student per calendar month; moving the same session again counts again. FAQ F016: new_datetime must not fall on 30 December through 3 January in the programme timezone (Asia/Kolkata), whatever offset the datetime is written in. new_datetime must be ISO 8601 with an offset and must differ from the current start. Errors: not_found = unknown session id; forbidden = session outside the caller\'s scope; invalid_request = bad or under-12-hour datetime, a completed/cancelled/past/<12h-away session, a datetime in the winter break, a no-op move to the current start, or the monthly limit is reached; needs_clarification = the new time overlaps another scheduled session for this student or for the same mentor. Refusals do not mutate state, write the log, or use the allowance.',
  input_schema: {
    type: 'object',
    properties: {
      session_id: {
        type: 'string',
        description: 'Id of the session to move, e.g. "S005". It must belong to a student the caller can act for.',
      },
      new_datetime: {
        type: 'string',
        description: 'New start as ISO 8601 with an offset, e.g. "2026-12-28T17:30:00+05:30". Must be at least 12 hours from now, not equal to the current start, and not on 30 Dec-3 Jan.',
      },
    },
    required: ['session_id', 'new_datetime'],
    additionalProperties: false,
  },

  handler(args, ctx) {
    const sessionId = normId(args.session_id);
    const newDatetime = args.new_datetime;

    const session = findSession(sessionId);
    if (!session) throw notFound(`No session with id ${sessionId}.`);

    assertSessionAccess(ctx.db, ctx.caller, session);

    const instant = parseInstant(newDatetime);
    if (instant === null) {
      throw invalid('new_datetime must be an ISO 8601 datetime with an offset, e.g. 2026-12-28T17:30:00+05:30.');
    }
    if (session.status !== 'scheduled') {
      throw invalid(`Session ${sessionId} is ${session.status}; only scheduled sessions can be moved.`);
    }

    // Notice, no-op, blackout and cap checks all happen before any mutation,
    // log write or allowance increment.
    if (session.startMs === null) {
      throw invalid(`Session ${sessionId} has no usable start time and cannot be rescheduled.`);
    }
    const earliestStartMs = ctx.nowMs + NOTICE_MS;
    if (session.startMs < ctx.nowMs) {
      throw invalid(`Session ${sessionId} already took place; it cannot be rescheduled.`);
    }
    if (session.startMs < earliestStartMs) {
      throw invalid(`Session ${sessionId} starts in less than 12 hours; current policy requires at least 12 hours' notice.`);
    }
    if (instant <= ctx.nowMs) throw invalid('new_datetime must be in the future.');
    if (instant < earliestStartMs) {
      throw invalid('new_datetime must be at least 12 hours from now under the current reschedule policy.');
    }
    if (instant === session.startMs) {
      throw invalid('new_datetime is the same as the session\'s current start; the session would not change.');
    }

    const timeZone = ctx.db.meta.timezone;
    const localDate = dateInTimeZone(instant, timeZone);
    if (WINTER_BLACKOUT_MM_DD.has(localDate.slice(5))) {
      throw invalid(`new_datetime falls on ${localDate} in ${timeZone}; there are no sessions from 30 December to 3 January (FAQ F016).`);
    }

    // meta.now carries the programme's offset, so its YYYY-MM is the local month.
    const monthKey = getNowIso().slice(0, 7);
    if (getMonthlyRescheduleCount(monthKey, session.student_id) >= MAX_RESCHEDULES_PER_MONTH) {
      throw invalid(
        `Student ${session.student_id} has already used the limit of ${MAX_RESCHEDULES_PER_MONTH} reschedules in ${monthKey}.`,
      );
    }

    const candidateEnd = instant + durationMs(session);
    const sameStudentCollision = ctx.db.sessions.find(
      (s) =>
        s.session_id !== sessionId &&
        s.student_id === session.student_id &&
        s.status === 'scheduled' &&
        s.startMs !== null &&
        overlaps(instant, candidateEnd, s.startMs, s.startMs + durationMs(s)),
    );
    if (sameStudentCollision) {
      throw clarify(
        `Student ${session.student_id} already has session ${sameStudentCollision.session_id} overlapping that time. Ask for a different time.`,
      );
    }

    const mentorCollision = ctx.db.sessions.find(
      (s) =>
        s.session_id !== sessionId &&
        s.mentor_id === session.mentor_id &&
        s.status === 'scheduled' &&
        s.startMs !== null &&
        overlaps(instant, candidateEnd, s.startMs, s.startMs + durationMs(s)),
    );
    if (mentorCollision) {
      // Never reveal the other family's student or session id.
      throw clarify('That time overlaps another session for the student\'s mentor. Ask for a different time.');
    }

    const updated = updateSession(sessionId, { start: newDatetime });
    appendAction({
      at: getNowIso(),
      tool: 'reschedule_session',
      caller_id: ctx.caller.id,
      role: ctx.caller.role,
      args: { session_id: sessionId, new_datetime: newDatetime },
      result_id: sessionId,
    });
    recordReschedule(monthKey, session.student_id);
    return { session: projectSession(updated) };
  },
};
