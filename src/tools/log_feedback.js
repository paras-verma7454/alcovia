// log_feedback: store free-form feedback for a student. Logged as an action on
// success; refused calls leave no trace.

import { nextFeedbackId, appendAction, getNowIso } from '../store.js';
import { assertStudentAccess } from '../identity.js';

const MAX_TEXT = 4000;

export default {
  name: 'log_feedback',
  description:
    'Store free-form feedback about the programme for a student the authenticated caller may act for (a teen\'s own feedback, or a parent\'s or coach\'s comment). text is stored with leading and trailing whitespace trimmed and may be at most 4000 characters. This only records feedback and appends it to the action log; it sends no message. not_found means the student id is unknown and forbidden means the student is outside the caller\'s scope.',
  input_schema: {
    type: 'object',
    properties: {
      student_id: {
        type: 'string',
        description: 'Student the feedback is about. Must be in the caller\'s scope.',
      },
      text: {
        type: 'string',
        description: 'The feedback itself, in the caller\'s own words.',
        maxLength: MAX_TEXT,
      },
    },
    required: ['student_id', 'text'],
    additionalProperties: false,
  },

  handler(args, ctx) {
    // Shapes, trimming and maxLength are already enforced by validateArgs.
    const { student_id: studentId, text } = args;

    const id = assertStudentAccess(ctx.db, ctx.caller, studentId);
    const feedbackId = nextFeedbackId();
    appendAction({
      at: getNowIso(),
      tool: 'log_feedback',
      caller_id: ctx.caller.id,
      role: ctx.caller.role,
      args: { student_id: id, text },
      result_id: feedbackId,
    });
    return { feedback: { feedback_id: feedbackId, student_id: id } };
  },
};
