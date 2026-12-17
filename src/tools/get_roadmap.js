// get_roadmap: a student's goals and milestones. Missing roadmap is not_found,
// never an invented empty plan.

import { assertStudentAccess } from '../identity.js';
import { notFound } from '../errors.js';
import { projectRoadmap } from '../project.js';

export default {
  name: 'get_roadmap',
  description:
    'Fetch a student\'s roadmap: their goals, each broken into milestones with status and due dates. Use it when a caller asks what a student is working towards or how a goal is progressing. Only works for a student in the caller\'s scope; a student with no roadmap on file returns not_found.',
  input_schema: {
    type: 'object',
    properties: {
      student_id: {
        type: 'string',
        description: 'The student whose roadmap to fetch, e.g. "ST003". Must be in the caller\'s scope.',
      },
    },
    required: ['student_id'],
    additionalProperties: false,
  },

  /**
   * @param {{ student_id: string }} args
   * @param {{ caller: { role: string, id: string, studentIds: Set<string> }, db: object }} ctx
   */
  handler(args, ctx) {
    const id = assertStudentAccess(ctx.db, ctx.caller, args?.student_id);
    const roadmap = ctx.db.roadmaps.find((r) => r.student_id === id);
    if (!roadmap) throw notFound(`No roadmap on file for student ${id}.`);

    return projectRoadmap(roadmap);
  },
};
