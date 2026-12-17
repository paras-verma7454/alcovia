// list_sessions: one student's sessions, classified against meta.now.
// The dataset mixes 'Z' and '+05:30' timestamps, so store.js parsed each start
// into startMs (epoch ms); we compare numbers against ctx.nowMs and never the
// wall clock or the raw strings.

import { assertStudentAccess } from '../identity.js';
import { projectSession } from '../project.js';

// Upcoming = scheduled AND starting at or after now. Everything else is past:
// completed, cancelled, or scheduled-but-stale (S006's status was never updated).
const isUpcoming = (s, nowMs) => s.status === 'scheduled' && s.startMs !== null && s.startMs >= nowMs;

// Ascending by start instant, undated rows last, session_id as the tie-break.
function byStart(a, b) {
  if (a.startMs === null || b.startMs === null) {
    if (a.startMs !== b.startMs) return a.startMs === null ? 1 : -1;
  } else if (a.startMs !== b.startMs) {
    return a.startMs - b.startMs;
  }
  return a.session_id < b.session_id ? -1 : a.session_id > b.session_id ? 1 : 0;
}

export default {
  name: 'list_sessions',
  description:
    "Use this to answer questions about a student's sessions, e.g. \"when is my next session?\" or \"what have we done so far?\". Returns family-safe sessions sorted by start time, optionally filtered to 'upcoming' (scheduled and starting at or after now) or 'past' (completed, cancelled, or scheduled but already started). Only students the authenticated caller may act for are accepted; forbidden or not_found means the student is outside the caller's scope or unknown.",
  input_schema: {
    type: 'object',
    properties: {
      student_id: {
        type: 'string',
        description: "Student id such as 'ST001'. The caller must be allowed to act for this student.",
      },
      status: {
        type: 'string',
        enum: ['upcoming', 'past'],
        description:
          "Optional filter. 'upcoming' = scheduled sessions starting at or after now; 'past' = everything else, including stale 'scheduled' sessions whose start has passed. Omit to get all sessions.",
      },
    },
    required: ['student_id'],
    additionalProperties: false,
  },
  handler(args, ctx) {
    // The status enum is enforced by validateArgs.
    const { student_id, status } = args;
    const id = assertStudentAccess(ctx.db, ctx.caller, student_id);
    const rows = ctx.db.sessions
      .filter((s) => s.student_id === id)
      .filter((s) => {
        if (status === undefined) return true;
        return status === 'upcoming' ? isUpcoming(s, ctx.nowMs) : !isUpcoming(s, ctx.nowMs);
      })
      .sort(byStart);
    return { sessions: rows.map(projectSession) };
  },
};
