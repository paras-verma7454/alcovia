// Caller identity and access scope. The caller_id/role pair is the only source
// of authority: no tool argument can widen what a caller may see or do.

import { normId } from './normalize.js';
import { forbidden, invalid, notFound } from './errors.js';

const ROLES = new Set(['teen', 'parent', 'coach']);

/**
 * Resolve an authenticated caller to its scope.
 * @returns {{ role: string, id: string, studentIds: Set<string> }}
 */
export function resolveCaller(db, callerId, role) {
  if (typeof role !== 'string' || !ROLES.has(role)) {
    throw invalid('role must be one of: teen, parent, coach.');
  }
  if (typeof callerId !== 'string' || !callerId.trim()) {
    throw invalid('caller_id is required.');
  }
  const id = normId(callerId);

  if (role === 'teen') {
    const student = db.students.find((s) => s.student_id === id);
    if (!student) throw forbidden(`Caller ${id} is not a recognised teen account.`);
    return { role, id, studentIds: new Set([student.student_id]) };
  }
  if (role === 'parent') {
    const parent = db.parents.find((p) => p.parent_id === id);
    if (!parent) throw forbidden(`Caller ${id} is not a recognised parent account.`);
    return { role, id, studentIds: new Set(parent.student_ids) };
  }
  const coach = db.coaches.find((c) => c.coach_id === id);
  if (!coach) throw forbidden(`Caller ${id} is not a recognised coach account.`);
  return { role, id, studentIds: new Set(coach.student_ids) };
}

/**
 * Validate a student_id argument against the caller's scope.
 * Order matters: unknown ids are not_found, existing-but-unowned ids are
 * forbidden, so the response never reveals another family's data.
 */
export function assertStudentAccess(db, caller, studentId) {
  if (typeof studentId !== 'string' || !studentId.trim()) {
    throw invalid('student_id is required.');
  }
  const id = normId(studentId);
  // Existence is checked before scope: a scoped id must still name a real
  // student, or downstream code would dereference a missing record.
  const exists = db.students.some((s) => s.student_id === id);
  if (!exists) throw notFound(`No student with id ${id}.`);
  if (caller.studentIds.has(id)) return id;
  throw forbidden(`You do not have access to student ${id}.`);
}

/** Access check for a session: the caller must be able to act for its student. */
export function assertSessionAccess(db, caller, session) {
  return assertStudentAccess(db, caller, session.student_id);
}
