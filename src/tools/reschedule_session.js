// reschedule_session: move a scheduled session to a new time. It is an action
// tool, so each success is appended to the action log and refusals are not.

import {
  findSession,
  getNowIso,
  getMonthlyRescheduleCount,
  isUpcomingSession,
  commitReschedule,
} from '../store.js';
import { assertSessionAccess } from '../identity.js';
import { normId, parseInstant } from '../normalize.js';
import { invalid, notFound, clarify } from '../errors.js';
import { projectSession } from '../project.js';
import {
  RESCHEDULE_POLICY,
  NOTICE_MS,
  sessionDurationMs,
  overlaps,
  monthKeyOf,
  winterBreakDate,
} from '../reschedulePolicy.js';

const { noticeHours, maxReschedulesPerMonth, winterBreak } = RESCHEDULE_POLICY;

export default {
  name: 'reschedule_session',
  description:
    `Move one scheduled session to a new date and time. Only sessions of students the authenticated caller may act for can be moved (a teen's own, a parent's children, a coach's assigned students). Current policy (FAQ F017): at least ${noticeHours} hours' notice before the session's current start and before new_datetime, and at most ${maxReschedulesPerMonth} successful reschedules per student per calendar month; moving the same session again counts again. FAQ F016: new_datetime must not fall on the winter break (${winterBreak.label}) in the programme timezone, whatever offset the datetime is written in. new_datetime must be ISO 8601 with an offset and must differ from the current start. Errors: not_found = unknown session id; forbidden = session outside the caller's scope; invalid_request = bad or under-${noticeHours}-hour datetime, a completed/cancelled/past/<${noticeHours}h-away session, a datetime in the winter break, a no-op move to the current start, or the monthly limit is reached; needs_clarification = the new time overlaps another scheduled session for this student or for the same mentor. Refusals do not mutate state, write the log, or use the allowance.`,
  input_schema: {
    type: 'object',
    properties: {
      session_id: {
        type: 'string',
        description: 'Id of the session to move, e.g. "S005". It must belong to a student the caller can act for.',
      },
      new_datetime: {
        type: 'string',
        description: `New start as ISO 8601 with an offset, e.g. "2026-12-28T17:30:00+05:30". Must be at least ${noticeHours} hours from now, not equal to the current start, and not on the winter break (${winterBreak.label}).`,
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
    if (!isUpcomingSession(session, ctx.nowMs)) {
      throw invalid(`Session ${sessionId} already took place; it cannot be rescheduled.`);
    }
    if (session.startMs < earliestStartMs) {
      throw invalid(`Session ${sessionId} starts in less than ${noticeHours} hours; current policy requires at least ${noticeHours} hours' notice.`);
    }
    if (instant <= ctx.nowMs) throw invalid('new_datetime must be in the future.');
    if (instant < earliestStartMs) {
      throw invalid(`new_datetime must be at least ${noticeHours} hours from now under the current reschedule policy.`);
    }
    if (instant === session.startMs) {
      throw invalid('new_datetime is the same as the session\'s current start; the session would not change.');
    }

    const timeZone = ctx.db.meta.timezone;
    const breakDate = winterBreakDate(instant, timeZone);
    if (breakDate !== null) {
      throw invalid(`new_datetime falls on ${breakDate} in ${timeZone}; there are no sessions from ${winterBreak.label} (FAQ F016).`);
    }

    // The allowance month is the programme's local calendar month, using the
    // same timezone conversion as the winter-break check.
    const monthKey = monthKeyOf(ctx.nowMs, timeZone);
    if (getMonthlyRescheduleCount(monthKey, session.student_id) >= maxReschedulesPerMonth) {
      throw invalid(
        `Student ${session.student_id} has already used the limit of ${maxReschedulesPerMonth} reschedules in ${monthKey}.`,
      );
    }

    const candidateEnd = instant + sessionDurationMs(session);
    const sameStudentCollision = ctx.db.sessions.find(
      (s) =>
        s.session_id !== sessionId &&
        s.student_id === session.student_id &&
        s.status === 'scheduled' &&
        s.startMs !== null &&
        overlaps(instant, candidateEnd, s.startMs, s.startMs + sessionDurationMs(s)),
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
        overlaps(instant, candidateEnd, s.startMs, s.startMs + sessionDurationMs(s)),
    );
    if (mentorCollision) {
      // Never reveal the other family's student or session id.
      throw clarify('That time overlaps another session for the student\'s mentor. Ask for a different time.');
    }

    const updated = commitReschedule({
      entry: {
        at: getNowIso(),
        tool: 'reschedule_session',
        caller_id: ctx.caller.id,
        role: ctx.caller.role,
        args: { session_id: sessionId, new_datetime: newDatetime },
        result_id: sessionId,
      },
      sessionId,
      start: newDatetime,
      monthKey,
      studentId: session.student_id,
    });
    return { session: projectSession(updated) };
  },
};
