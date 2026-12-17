// list_students: the caller's roster, optionally filtered by a name substring.
// Scope comes only from the caller identity -- no argument can widen it.

import { normName } from '../normalize.js';
import { projectStudent } from '../project.js';

export default {
  name: 'list_students',
  description:
    'List the students the authenticated caller may act for: a teen sees only themself, a parent their children, a coach their assigned students. Optionally filter by a case-insensitive substring of the name. Returns an empty list when nothing matches; it never reveals students outside the caller\'s scope.',
  input_schema: {
    type: 'object',
    properties: {
      name: {
        type: 'string',
        description: 'Optional case-insensitive substring to filter students by name, e.g. "aarav".',
      },
    },
    required: [],
    additionalProperties: false,
  },

  /**
   * @param {{ name?: string }} args
   * @param {{ caller: { role: string, id: string, studentIds: Set<string> }, db: object }} ctx
   */
  handler(args, ctx) {
    const { caller, db } = ctx;
    const needle = args.name ? normName(args.name) : '';
    const byId = new Map(db.students.map((s) => [s.student_id, s]));

    // Default sort on ids is deterministic; map afterwards so order is kept.
    const students = [...caller.studentIds]
      .sort()
      .map((id) => byId.get(id))
      .filter(Boolean)
      .filter((s) => !needle || normName(s.name).includes(needle))
      .map(projectStudent);

    return { students };
  },
};
