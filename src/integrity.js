// Dataset integrity: cross-file references and value invariants that must hold
// before the store is usable. One gate at load time means no tool ever runs on
// a half-valid world. The shipped dataset intentionally contains identical
// duplicate session rows (S057) and stale FAQ duplicates; identical duplicates
// are allowed here and deduped by the store, while conflicting ones are errors.

const SESSION_STATUSES = new Set(['scheduled', 'completed', 'cancelled']);
const STUDENT_STATUSES = new Set(['active', 'paused']);

/**
 * Index a primary key, reporting missing values and duplicates. With
 * `allowIdentical`, a repeated id is accepted only when the rows are
 * byte-identical (the S057 case).
 */
function indexIds(label, rows, key, add, { allowIdentical = false } = {}) {
  const seen = new Map();
  for (const row of rows) {
    const id = row[key];
    if (typeof id !== 'string' || id.length === 0) {
      add(`${label} has a row without ${key}`);
      continue;
    }
    const prior = seen.get(id);
    if (prior === undefined) {
      seen.set(id, row);
      continue;
    }
    if (allowIdentical && JSON.stringify(prior) === JSON.stringify(row)) continue;
    add(`${label} has duplicate ${key} ${id}`);
  }
  return new Set(seen.keys());
}

/** Throw one aggregated Error if the normalized dataset is inconsistent. */
export function assertDatasetIntegrity(db) {
  const problems = [];
  const add = (problem) => problems.push(problem);

  // --- primary keys ---------------------------------------------------------
  const studentIds = indexIds('students', db.students, 'student_id', add);
  const parentIds = indexIds('parents', db.parents, 'parent_id', add);
  const coachIds = indexIds('coaches', db.coaches, 'coach_id', add);
  indexIds('roadmaps', db.roadmaps, 'student_id', add);
  indexIds('faqs', db.faqs, 'faq_id', add);
  indexIds('sessions', db.sessions, 'session_id', add, { allowIdentical: true });
  indexIds('progress_logs', db.progressLogs, 'log_id', add, { allowIdentical: true });

  // --- forward references ---------------------------------------------------
  for (const s of db.students) {
    if (!coachIds.has(s.coach_id)) add(`students ${s.student_id} references unknown coach ${s.coach_id}`);
    for (const parentId of s.parent_ids ?? []) {
      if (!parentIds.has(parentId)) add(`students ${s.student_id} references unknown parent ${parentId}`);
    }
  }
  for (const p of db.parents) {
    for (const studentId of p.student_ids ?? []) {
      if (!studentIds.has(studentId)) add(`parents ${p.parent_id} references unknown student ${studentId}`);
    }
  }
  for (const c of db.coaches) {
    for (const studentId of c.student_ids ?? []) {
      if (!studentIds.has(studentId)) add(`coaches ${c.coach_id} references unknown student ${studentId}`);
    }
  }
  for (const r of db.roadmaps) {
    if (!studentIds.has(r.student_id)) add(`roadmaps references unknown student ${r.student_id}`);
  }
  for (const s of db.sessions) {
    if (!studentIds.has(s.student_id)) add(`sessions ${s.session_id} references unknown student ${s.student_id}`);
  }
  for (const l of db.progressLogs) {
    if (!studentIds.has(l.student_id)) add(`progress_logs ${l.log_id} references unknown student ${l.student_id}`);
  }

  // --- reverse references (both directions must agree) ----------------------
  const studentById = new Map(db.students.map((s) => [s.student_id, s]));
  const parentById = new Map(db.parents.map((p) => [p.parent_id, p]));
  const coachById = new Map(db.coaches.map((c) => [c.coach_id, c]));

  for (const p of db.parents) {
    for (const studentId of p.student_ids ?? []) {
      const student = studentById.get(studentId);
      if (student && !(student.parent_ids ?? []).includes(p.parent_id)) {
        add(`parents ${p.parent_id} lists student ${studentId}, but that student does not list the parent`);
      }
    }
  }
  for (const s of db.students) {
    for (const parentId of s.parent_ids ?? []) {
      const parent = parentById.get(parentId);
      if (parent && !(parent.student_ids ?? []).includes(s.student_id)) {
        add(`students ${s.student_id} lists parent ${parentId}, but that parent does not list the student`);
      }
    }
  }
  for (const c of db.coaches) {
    for (const studentId of c.student_ids ?? []) {
      const student = studentById.get(studentId);
      if (student && student.coach_id !== c.coach_id) {
        add(`coaches ${c.coach_id} lists student ${studentId}, but that student's coach is ${student.coach_id}`);
      }
    }
  }
  for (const s of db.students) {
    const coach = coachById.get(s.coach_id);
    if (coach && !(coach.student_ids ?? []).includes(s.student_id)) {
      add(`students ${s.student_id} has coach ${s.coach_id}, but that coach does not list the student`);
    }
  }

  // --- relationship lists ---------------------------------------------------
  for (const [label, rows, key, field] of [
    ['students', db.students, 'student_id', 'parent_ids'],
    ['parents', db.parents, 'parent_id', 'student_ids'],
    ['coaches', db.coaches, 'coach_id', 'student_ids'],
  ]) {
    for (const row of rows) {
      const values = row[field] ?? [];
      if (new Set(values).size !== values.length) add(`${label} ${row[key]} repeats an id in ${field}`);
    }
  }

  // --- values the tools rely on --------------------------------------------
  for (const s of db.students) {
    if (!STUDENT_STATUSES.has(s.status)) add(`students ${s.student_id} has unknown status ${JSON.stringify(s.status)}`);
  }
  for (const s of db.sessions) {
    if (s.startMs === null) add(`sessions ${s.session_id} has an unparseable start ${JSON.stringify(s.start)}`);
    if (!SESSION_STATUSES.has(s.status)) add(`sessions ${s.session_id} has unknown status ${JSON.stringify(s.status)}`);
    if (s.duration_min != null && !(Number.isFinite(s.duration_min) && s.duration_min > 0)) {
      add(`sessions ${s.session_id} has invalid duration_min ${JSON.stringify(s.duration_min)}`);
    }
  }

  // No mentors file exists, so the id-to-name mapping is the consistency we can check.
  const mentorNames = new Map();
  for (const s of db.sessions) {
    if (typeof s.mentor_id !== 'string' || s.mentor_id.length === 0) {
      add(`sessions ${s.session_id} has no mentor_id`);
      continue;
    }
    const name = String(s.mentor_name ?? '').trim();
    const prior = mentorNames.get(s.mentor_id);
    if (prior === undefined) mentorNames.set(s.mentor_id, name);
    else if (prior !== name) add(`mentor ${s.mentor_id} has conflicting names ${JSON.stringify(prior)} and ${JSON.stringify(name)}`);
  }

  if (problems.length > 0) {
    const plural = problems.length === 1 ? 'problem' : 'problems';
    throw new Error(`Dataset integrity check failed (${problems.length} ${plural}):\n- ${problems.join('\n- ')}`);
  }
}
