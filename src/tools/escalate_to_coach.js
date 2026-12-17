// escalate_to_coach: raise a task for the student's coach. Logged as an action
// on success; refused calls leave no trace.

import { findStudent, nextTaskId, appendAction, getNowIso } from '../store.js';
import { assertStudentAccess } from '../identity.js';

const MAX_SUMMARY = 2000;

export default {
  name: 'escalate_to_coach',
  description:
    'Create a follow-up task for a student\'s coach when something needs staff attention, such as a mentor change, a scheduling conflict or a wellbeing concern. This only records the task and appends it to the action log; it does not send a WhatsApp message or otherwise contact the coach. Any caller may escalate for a student the authenticated caller may act for, giving a short reason label and a summary of at most 2000 characters. not_found means the student id is unknown and forbidden means the student is outside the caller\'s scope.',
  input_schema: {
    type: 'object',
    properties: {
      student_id: {
        type: 'string',
        description: 'Student the escalation is about. Must be in the caller\'s scope.',
      },
      reason: {
        type: 'string',
        description: 'Short label for why the coach should follow up, e.g. "mentor_change" or "schedule_conflict".',
      },
      summary: {
        type: 'string',
        description: 'What happened and what is needed, in the caller\'s own words.',
        maxLength: MAX_SUMMARY,
      },
    },
    required: ['student_id', 'reason', 'summary'],
    additionalProperties: false,
  },

  handler(args, ctx) {
    // Shapes, trimming and maxLength are already enforced by validateArgs.
    const { student_id: studentId, reason, summary } = args;

    const id = assertStudentAccess(ctx.db, ctx.caller, studentId);
    const student = findStudent(id);

    const taskId = nextTaskId();
    appendAction({
      at: getNowIso(),
      tool: 'escalate_to_coach',
      caller_id: ctx.caller.id,
      role: ctx.caller.role,
      args: { student_id: id, reason, summary },
      result_id: taskId,
    });
    return {
      task: { task_id: taskId, student_id: id, coach_id: student.coach_id, reason },
    };
  },
};
