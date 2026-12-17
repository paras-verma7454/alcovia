// Tool registry. Every tool module default-exports:
//   { name, description, input_schema, handler(args, ctx) }
// where ctx = { caller, db, nowMs, store } and caller = { role, id, studentIds }.
// `description` and `input_schema` are what a model reads from GET /tools, so
// they are part of the product, not documentation.

import listStudents from './list_students.js';
import getRoadmap from './get_roadmap.js';
import listSessions from './list_sessions.js';
import getProgress from './get_progress.js';
import searchFaqs from './search_faqs.js';
import rescheduleSession from './reschedule_session.js';
import escalateToCoach from './escalate_to_coach.js';
import logFeedback from './log_feedback.js';

const all = [
  listStudents,
  getRoadmap,
  listSessions,
  getProgress,
  searchFaqs,
  rescheduleSession,
  escalateToCoach,
  logFeedback,
];

export const tools = new Map(all.map((t) => [t.name, t]));
