// get_progress: one student's progress entries, optionally within an inclusive
// date range. Dataset dates arrive as YYYY-MM-DD or DD/MM/YYYY; store.js parsed
// each row once into parsedDate (canonical ISO, or null when unparseable).
// Unparseable dates are never guessed into a range -- they are excluded
// whenever 'from' or 'to' is given.

import { invalid } from '../errors.js';
import { assertStudentAccess } from '../identity.js';
import { parseIsoDateArg } from '../normalize.js';
import { projectProgress } from '../project.js';

/** Strict YYYY-MM-DD argument parser: undefined -> null, bad value -> invalid. */
function parseRangeArg(value, name) {
  if (value === undefined) return null;
  const parsed = parseIsoDateArg(value);
  if (parsed === null) throw invalid(`${name} must be a date in YYYY-MM-DD format.`);
  return parsed;
}

// Ascending by date, undated rows last, log_id as the tie-break.
function byDate(a, b) {
  if (a.parsedDate === null || b.parsedDate === null) {
    if (a.parsedDate !== b.parsedDate) return a.parsedDate === null ? 1 : -1;
  } else if (a.parsedDate !== b.parsedDate) {
    return a.parsedDate < b.parsedDate ? -1 : 1;
  }
  return a.log_id < b.log_id ? -1 : a.log_id > b.log_id ? 1 : 0;
}

export default {
  name: 'get_progress',
  description:
    "Use this to answer questions about a student's progress history, optionally limited to a date range ('from' and 'to' are inclusive YYYY-MM-DD dates). Returns entries sorted by date, earliest first, without who logged them; an empty list means no entries in range, not an error. Only students the authenticated caller may act for are accepted; forbidden or not_found means the student is outside the caller's scope or unknown.",
  input_schema: {
    type: 'object',
    properties: {
      student_id: {
        type: 'string',
        description: "Student id such as 'ST001'. The caller must be allowed to act for this student.",
      },
      from: {
        type: 'string',
        description: "Optional inclusive start date in YYYY-MM-DD format, e.g. '2026-11-01'.",
      },
      to: {
        type: 'string',
        description: "Optional inclusive end date in YYYY-MM-DD format, e.g. '2026-12-21'. Must not be before 'from'.",
      },
    },
    required: ['student_id'],
    additionalProperties: false,
  },
  handler(args, ctx) {
    const { student_id } = args;
    const from = parseRangeArg(args.from, 'from');
    const to = parseRangeArg(args.to, 'to');
    if (from !== null && to !== null && from > to) {
      throw invalid("'from' must be on or before 'to'.");
    }
    const id = assertStudentAccess(ctx.db, ctx.caller, student_id);
    const ranged = from !== null || to !== null;
    const rows = ctx.db.progressLogs
      .filter((l) => l.student_id === id)
      .filter((l) => {
        if (!ranged) return true;
        if (l.parsedDate === null) return false;
        return (from === null || l.parsedDate >= from) && (to === null || l.parsedDate <= to);
      })
      .sort(byDate);
    return { entries: rows.map(projectProgress) };
  },
};
